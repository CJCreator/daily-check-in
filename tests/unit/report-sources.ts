import fs from "fs";
import path from "path";

/**
 * The attendance report is split across the route file and src/features/reports/*.
 * Source-grep tests read them all as one text so assertions keep their meaning.
 */
export function readReportSources(): string {
  const root = process.cwd();
  const dir = path.resolve(root, "src/features/reports");
  const files = [
    path.resolve(root, "src/routes/_authenticated/report.tsx"),
    ...fs
      .readdirSync(dir)
      .filter((f) => /\.tsx?$/.test(f))
      .sort()
      .map((f) => path.join(dir, f)),
  ];
  return files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
}
