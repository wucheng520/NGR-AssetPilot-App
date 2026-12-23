const { contextBridge, ipcRenderer } = require("electron");
const methods = [
  "importBytes",
  "projectStatus",
  "refreshProject",
  "updater",
  "localMcp",
  "taskSnapshot",
  "taskAction",
  "catalogList",
  "catalogSave",
  "catalogImport",
  "catalogOpenFolder",
  "catalogReveal",
  "catalogExport",
  "catalogPreview",
  "catalogImageTrash",
  "catalogImageTrashOpen",
  "catalogImageDelete",
  "catalogImageRestore",
  "catalogReplace",
  "catalogCommentsExport",
  "boot",
  "list",
  "save",
  "history",
  "restore",
  "pickImages",
  "addImage",
  "chooseLibrary",
  "createLibrary",
  "createDemo",
  "settings",
  "updateSettings",
  "chooseModels",
  "models",
  "loadModels",
  "index",
  "pauseIndex",
  "rebuildIndex",
  "search",
  "copy",
  "openFigma",
  "openDataFolder",
  "syncChooseDirectory",
  "syncDismissSetup",
  "syncMigrate",
  "syncStatus",
  "syncSubmit",
  "syncRetryTask",
  "syncCancelTask",
  "syncDiscardTask",
  "syncHistory",
  "syncImportLateCommit",
  "syncCreateCheckpoint",
  "syncCleanupHistory",
  "syncRestoreAsDraft",
  "syncChooseDataDirectory",
  "syncCheckUpdates",
  "asset",
  "ackTray",
  "quit",
];
const api = {};
for (const method of methods)
  api[method] = (arg) => ipcRenderer.invoke("quick:" + method, arg);
api.onEvent = (callback) => {
  const listener = (_, data) => callback(data);
  ipcRenderer.on("quick:event", listener);
  return () => ipcRenderer.removeListener("quick:event", listener);
};
// Only the native Windows workbench gets an overlay title bar. Browser hosts
// receive neither this flag nor the theme bridge, so they keep their own chrome.
api.windowChrome = { titleBar: process.platform === "win32" };
api.setWindowTheme = (theme) =>
  ipcRenderer.invoke("quick:windowTheme", theme);
contextBridge.exposeInMainWorld("quickUI", api);
