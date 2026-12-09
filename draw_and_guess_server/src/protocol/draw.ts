import type { DrawData, Point } from "./types.js";

export function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function point(value: unknown): value is Point {
    return record(value) && [value.x, value.y].every(n => typeof n === "number" && n >= 0 && n <= 1);
}
function color(value: unknown): value is string {
    return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}
export function parseDraw(value: unknown): DrawData | undefined {
    if (!record(value)) return;
    if (value.type === "clear") return { type: "clear" };
    if (!color(value.color)) return;
    if (value.type === "fill" && point(value.point)) {
        return { type: "fill", color: value.color, point: { x: value.point.x, y: value.point.y } };
    }
    if (value.type === "stroke" && (value.tool === "pen" || value.tool === "eraser") &&
        typeof value.size === "number" && Number.isFinite(value.size) && value.size > 0 &&
        Array.isArray(value.points) && value.points.length > 0 && value.points.length <= 2048 &&
        value.points.every(point)) {
        return { type: "stroke", tool: value.tool, size: value.size, color: value.color,
            points: value.points.map(({ x, y }) => ({ x, y })) };
    }
}
