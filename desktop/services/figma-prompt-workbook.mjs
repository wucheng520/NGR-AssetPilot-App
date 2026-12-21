import { open, writeFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import { DesktopError } from "../shared/core.mjs";

const heading = "提示词";
const columns = [
  { key: "text", header: heading, width: 90 },
  { key: "id", header: "编号", width: 39 },
  { key: "author", header: "修改人", width: 20 },
  { key: "addedAt", header: "添加时间", width: 31 },
  { key: "modifiedAt", header: "修改时间", width: 31 },
];
const filters = [{ name: "Excel 工作簿", extensions: ["xlsx"] }];
const maxRows = 5000;
const maxTextLength = 32767;
const maxWorkbookBytes = 8 * 1024 * 1024;

function readCellText(cell) {
  if (cell.value == null) return "";
  if (typeof cell.value === "string") return cell.value.trim();
  if (Array.isArray(cell.value.richText)) return cell.value.richText.map((part) => part.text).join("").trim();
  return null;
}

function readTime(cell) {
  if (cell.value instanceof Date) return cell.value.toISOString();
  const text = readCellText(cell);
  if (!text) return text;
  const timestamp = Date.parse(text);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

export async function readPromptWorkbook(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new DesktopError("PROMPT_WORKBOOK_INVALID", "无法读取 Excel 文件，请使用下载的模板");
  }
  const sheet = workbook.getWorksheet(heading) ?? workbook.worksheets[0];
  const headers = new Map();
  sheet?.getRow(1).eachCell((cell, index) => headers.set(cell.text.trim(), index));
  if (!headers.has(heading)) throw new DesktopError("PROMPT_WORKBOOK_INVALID", "缺少「提示词」列，请下载模板重新填写");
  if (sheet.rowCount > maxRows + 1) throw new DesktopError("PROMPT_WORKBOOK_INVALID", "每次最多导入 5000 条提示词");

  const prompts = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const text = readCellText(row.getCell(headers.get(heading)));
    if (text === null || text.length > maxTextLength) {
      throw new DesktopError("PROMPT_WORKBOOK_INVALID", `第 ${index} 行提示词需要填写为文本，最多 32767 个字符`);
    }
    if (!text) return;
    const record = { text };
    for (const { key, header } of columns.slice(1)) {
      if (!headers.has(header)) continue;
      const cell = row.getCell(headers.get(header));
      const value = key.endsWith("At") ? readTime(cell) : readCellText(cell);
      if (value === null || value.length > 256) {
        throw new DesktopError("PROMPT_WORKBOOK_INVALID", `第 ${index} 行「${header}」格式无效`);
      }
      if (value) record[key] = value;
    }
    prompts.push(record);
  });
  return prompts;
}

export async function createPromptWorkbook(prompts) {
  if (!Array.isArray(prompts) || prompts.length > maxRows || prompts.some((record) => (
    typeof record?.text !== "string" || !record.text.trim() || record.text.length > maxTextLength ||
    columns.slice(1).some(({ key }) => typeof record[key] !== "string" || record[key].length > 256)
  ))) throw new DesktopError("PROMPT_WORKBOOK_INVALID", "最多可导出 5000 条提示词，每条最多 32767 个字符");

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(heading, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = columns.map((column) => ({
    ...column, style: { numFmt: "@", alignment: { wrapText: true, vertical: "top" } },
  }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF126F70" } };
  for (const record of prompts) sheet.addRow(record);
  return workbook.xlsx.writeBuffer();
}

export async function handleFigmaPromptWorkbook(dialog, window, request) {
  if (request?.action === "import") {
    const result = await dialog.showOpenDialog(window, {
      title: "导入 Figma 提示词",
      filters,
      properties: ["openFile"],
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    const file = await open(result.filePaths[0], "r");
    let buffer;
    try {
      const stats = await file.stat();
      if (!stats.isFile() || stats.size > maxWorkbookBytes) {
        throw new DesktopError("PROMPT_WORKBOOK_TOO_LARGE", "请选择 8 MB 以内的 Excel 文件");
      }
      const { bytesRead, buffer: allocated } = await file.read({ buffer: Buffer.alloc(stats.size + 1) });
      if (bytesRead !== stats.size) throw new DesktopError("PROMPT_WORKBOOK_CHANGED", "文件已变化，请重新选择");
      buffer = allocated.subarray(0, bytesRead);
    } finally {
      await file.close();
    }
    return { prompts: await readPromptWorkbook(buffer) };
  }

  if (request?.action !== "export" && request?.action !== "template") {
    throw new DesktopError("PROMPT_WORKBOOK_INVALID", "未知的提示词表格操作");
  }
  const template = request.action === "template";
  const buffer = await createPromptWorkbook(template ? [] : request.prompts);
  const result = await dialog.showSaveDialog(window, {
    title: template ? "下载 Figma 提示词模板" : "导出 Figma 提示词",
    defaultPath: template ? "Figma 提示词导入模板.xlsx" : "Figma 提示词.xlsx",
    filters,
    properties: ["showOverwriteConfirmation", "createDirectory"],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  const filePath = path.extname(result.filePath).toLowerCase() === ".xlsx" ? result.filePath : result.filePath + ".xlsx";
  await writeFile(filePath, Buffer.from(buffer));
  return { fileName: path.basename(filePath) };
}
