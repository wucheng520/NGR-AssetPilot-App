import React from "react";
export function AdvancedFilter({
  value,
  onChange,
}: {
  value: any;
  onChange: (v: any) => void;
}) {
  const fields = [
    ["name", "名称"],
    ["description", "描述"],
    ["tags", "标签"],
    ["status", "状态"],
    ["rating", "评分"],
    ["size", "大小（字节）"],
    ["metadata.width", "宽度"],
    ["metadata.height", "高度"],
    ["metadata.duration", "时长（秒）"],
  ];
  return (
    <div className="advanced-filter">
      <div>
        <b>组合条件</b>
        <select
          aria-label="条件组合"
          value={value.mode || "all"}
          onChange={(e) => onChange({ ...value, mode: e.target.value })}
        >
          <option value="all">满足所有条件</option>
          <option value="any">满足任意条件</option>
        </select>
        <button
          onClick={() =>
            onChange({
              ...value,
              conditions: [
                ...(value.conditions || []),
                { field: "name", op: "contains", value: "" },
              ],
            })
          }
        >
          添加条件
        </button>
        <label>
          颜色
          <input
            type="color"
            aria-label="颜色筛选"
            value={value.color || "#3485f6"}
            onChange={(e) => onChange({ ...value, color: e.target.value })}
          />
        </label>
        {value.color && (
          <button onClick={() => onChange({ ...value, color: "" })}>
            清除颜色
          </button>
        )}
      </div>
      {(value.conditions || []).map((c: any, i: number) => (
        <div key={i}>
          <select
            aria-label={"条件字段 " + (i + 1)}
            value={c.field}
            onChange={(e) =>
              onChange({
                ...value,
                conditions: value.conditions.map((v: any, j: number) =>
                  i === j ? { ...v, field: e.target.value } : v,
                ),
              })
            }
          >
            {fields.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <select
            aria-label={"条件关系 " + (i + 1)}
            value={c.op}
            onChange={(e) =>
              onChange({
                ...value,
                conditions: value.conditions.map((v: any, j: number) =>
                  i === j ? { ...v, op: e.target.value } : v,
                ),
              })
            }
          >
            {[
              ["contains", "包含"],
              ["eq", "等于"],
              ["not", "不包含"],
              ["gte", "大于等于"],
              ["lte", "小于等于"],
              ["empty", "为空"],
            ].map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          {c.op !== "empty" && (
            <input
              aria-label={"条件值 " + (i + 1)}
              value={c.value}
              onChange={(e) =>
                onChange({
                  ...value,
                  conditions: value.conditions.map((v: any, j: number) =>
                    i === j ? { ...v, value: e.target.value } : v,
                  ),
                })
              }
            />
          )}
          <button
            onClick={() =>
              onChange({
                ...value,
                conditions: value.conditions.filter(
                  (_: any, j: number) => j !== i,
                ),
              })
            }
          >
            移除
          </button>
        </div>
      ))}
    </div>
  );
}
