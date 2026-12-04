import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import path from "node:path";
import { existsSync } from "node:fs";
import type { ReportData } from "@/lib/reports";
import { formatDuration, formatMs, formatPercent } from "@/lib/utils";
import { DOWNTIME_CLASSES, ROOT_CAUSES } from "@/lib/constants";

const HEADERS = [
  "Monitor",
  "Type",
  "Status",
  "Actual uptime %",
  "Adjusted uptime %",
  "SLA target %",
  "Downtime",
  "Maintenance",
  "No data",
  "Incidents",
  "MTTR",
  "MTTD",
  "MTBF",
  "Avg response",
  "P95 response",
  "SLA status",
];

function monitorRow(monitor: ReportData["monitors"][number]): Array<string | number> {
  return [
    monitor.name,
    monitor.type,
    monitor.status,
    monitor.uptimePercent === null ? "No data" : monitor.uptimePercent.toFixed(4),
    monitor.adjustedUptime === null ? "No data" : monitor.adjustedUptime.toFixed(4),
    monitor.targetPercent ?? "—",
    formatDuration(monitor.downtimeSeconds),
    formatDuration(monitor.maintenanceSeconds),
    formatDuration(monitor.noDataSeconds),
    monitor.incidents,
    formatDuration(monitor.mttrSeconds),
    formatDuration(monitor.mttdSeconds),
    formatDuration(monitor.mtbfSeconds),
    formatMs(monitor.averageResponseMs),
    formatMs(monitor.p95ResponseMs),
    monitor.slaStatus ? monitor.slaStatus.replaceAll("_", " ") : "No policy",
  ];
}

export function buildReportCsv(report: ReportData): string {
  const escape = (value: unknown) => {
    const str = value === null || value === undefined ? "" : String(value);
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [
    "PulseWatch SLA report",
    `Period,${escape(report.range.label)}`,
    `Generated,${escape(report.generatedAt)}`,
    "",
    "Summary",
    `Monitors,${report.summary.monitors}`,
    `Actual uptime,${report.summary.actualUptime?.toFixed(4) ?? "No data"}`,
    `Adjusted uptime,${report.summary.adjustedUptime?.toFixed(4) ?? "No data"}`,
    `Total downtime (seconds),${report.summary.totalDowntimeSeconds}`,
    `Maintenance (seconds),${report.summary.maintenanceSeconds}`,
    `No data (seconds),${report.summary.noDataSeconds}`,
    `Incidents,${report.summary.incidents}`,
    `MTTR (seconds),${report.summary.mttrSeconds ?? ""}`,
    `MTTD (seconds),${report.summary.mttdSeconds ?? ""}`,
    `MTBF (seconds),${report.summary.mtbfSeconds ?? ""}`,
    `SLA compliance %,${report.summary.slaComplianceRate?.toFixed(3) ?? "No data"}`,
    "",
    HEADERS.join(","),
    ...report.monitors.map((m) => monitorRow(m).map(escape).join(",")),
    "",
    "Downtime by classification",
    "Classification,Seconds,Incidents",
    ...report.downtimeByClassification.map(
      (d) => `${escape(DOWNTIME_CLASSES[d.classification as keyof typeof DOWNTIME_CLASSES] ?? d.classification)},${d.seconds},${d.incidents}`,
    ),
    "",
    "SLA policies",
    "Policy,Target %,Actual %,Adjusted %,Allowed downtime,Actual downtime,Excluded downtime,Remaining budget,Status",
    ...report.sla.map((s) =>
      [
        escape(s.policy.name),
        s.targetPercent,
        s.actualUptime?.toFixed(4) ?? "No data",
        s.adjustedUptime?.toFixed(4) ?? "No data",
        s.allowedDowntimeSeconds,
        s.actualDowntimeSeconds,
        s.excludedDowntimeSeconds,
        s.remainingBudgetSeconds,
        s.status,
      ].join(","),
    ),
  ];
  return lines.join("\r\n");
}

export async function buildReportXlsx(report: ReportData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PulseWatch";
  workbook.created = new Date();
  const summary = workbook.addWorksheet("Summary");
  summary.columns = [{ width: 30 }, { width: 28 }];
  summary.addRow(["PulseWatch SLA report"]).font = { bold: true, size: 16 };
  summary.addRow(["Period", report.range.label]);
  summary.addRow(["From", report.range.from]);
  summary.addRow(["To", report.range.to]);
  summary.addRow(["Generated", report.generatedAt]);
  summary.addRow([]);
  const summaryRows: Array<[string, string | number]> = [
    ["Monitors", report.summary.monitors],
    ["Actual uptime", report.summary.actualUptime === null ? "No data" : `${report.summary.actualUptime.toFixed(4)}%`],
    ["Adjusted uptime", report.summary.adjustedUptime === null ? "No data" : `${report.summary.adjustedUptime.toFixed(4)}%`],
    ["Total downtime", formatDuration(report.summary.totalDowntimeSeconds)],
    ["Maintenance", formatDuration(report.summary.maintenanceSeconds)],
    ["No data", formatDuration(report.summary.noDataSeconds)],
    ["Incidents", report.summary.incidents],
    ["MTTR", formatDuration(report.summary.mttrSeconds)],
    ["MTTD", formatDuration(report.summary.mttdSeconds)],
    ["MTBF", formatDuration(report.summary.mtbfSeconds)],
    ["SLA compliance", report.summary.slaComplianceRate === null ? "No data" : `${report.summary.slaComplianceRate.toFixed(2)}%`],
  ];
  for (const [label, value] of summaryRows) {
    const row = summary.addRow([label, value]);
    row.getCell(1).font = { bold: true };
  }

  const monitorSheet = workbook.addWorksheet("Monitors");
  monitorSheet.addRow(HEADERS);
  monitorSheet.getRow(1).font = { bold: true };
  for (const monitor of report.monitors) monitorSheet.addRow(monitorRow(monitor));
  monitorSheet.columns.forEach((column, index) => {
    column.width = index === 0 ? 32 : index < 3 ? 16 : 18;
  });
  monitorSheet.views = [{ state: "frozen", ySplit: 1 }];

  const slaSheet = workbook.addWorksheet("SLA policies");
  slaSheet.addRow([
    "Policy",
    "Target %",
    "Actual %",
    "Adjusted %",
    "Allowed downtime (s)",
    "Actual downtime (s)",
    "Excluded downtime (s)",
    "Remaining budget (s)",
    "Status",
  ]);
  slaSheet.getRow(1).font = { bold: true };
  for (const evaluation of report.sla) {
    slaSheet.addRow([
      evaluation.policy.name,
      evaluation.targetPercent,
      evaluation.actualUptime?.toFixed(4) ?? "No data",
      evaluation.adjustedUptime?.toFixed(4) ?? "No data",
      evaluation.allowedDowntimeSeconds,
      evaluation.actualDowntimeSeconds,
      evaluation.excludedDowntimeSeconds,
      evaluation.remainingBudgetSeconds,
      evaluation.status,
    ]);
  }
  slaSheet.columns.forEach((column) => (column.width = 22));

  const downtimeSheet = workbook.addWorksheet("Downtime classification");
  downtimeSheet.addRow(["Classification", "Seconds", "Incidents"]);
  downtimeSheet.getRow(1).font = { bold: true };
  for (const row of report.downtimeByClassification) {
    downtimeSheet.addRow([DOWNTIME_CLASSES[row.classification as keyof typeof DOWNTIME_CLASSES] ?? row.classification, row.seconds, row.incidents]);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

function pdfFontPath(): string | null {
  const candidates = [
    path.join(process.cwd(), "src/assets/NotoSans-Variable.ttf"),
    path.join(process.cwd(), "assets/NotoSans-Variable.ttf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export async function buildReportPdf(report: ReportData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const fontPath = pdfFontPath();
    if (fontPath) {
      doc.registerFont("Body", fontPath);
      doc.font("Body");
    } else {
      doc.font("Helvetica");
    }

    doc.fontSize(18).text("PulseWatch SLA Report", { continued: false });
    doc.moveDown(0.3);
    doc.fontSize(9).fillColor("#666666").text(`${report.range.label} · Generated ${new Date(report.generatedAt).toUTCString()}`);
    doc.fillColor("#111111").moveDown(1);

    const cards: Array<[string, string]> = [
      ["Actual uptime", report.summary.actualUptime === null ? "No data" : `${report.summary.actualUptime.toFixed(3)}%`],
      ["Adjusted uptime", report.summary.adjustedUptime === null ? "No data" : `${report.summary.adjustedUptime.toFixed(3)}%`],
      ["Downtime", formatDuration(report.summary.totalDowntimeSeconds)],
      ["Incidents", String(report.summary.incidents)],
      ["MTTR", formatDuration(report.summary.mttrSeconds)],
      ["SLA compliance", report.summary.slaComplianceRate === null ? "No data" : `${report.summary.slaComplianceRate.toFixed(1)}%`],
    ];
    const startX = doc.page.margins.left;
    const width = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / 3;
    let y = doc.y;
    cards.forEach(([label, value], index) => {
      const x = startX + (index % 3) * width;
      if (index > 0 && index % 3 === 0) y += 42;
      doc.fontSize(8).fillColor("#666666").text(label, x, y, { width: width - 8 });
      doc.fontSize(13).fillColor("#111111").text(value, x, y + 12, { width: width - 8 });
    });
    doc.y = y + 50;
    doc.x = startX;

    doc.fontSize(11).fillColor("#111111").text("Monitor performance");
    doc.moveDown(0.4);
    const columns = [
      { label: "Monitor", width: 120 },
      { label: "Actual", width: 48 },
      { label: "Adjusted", width: 52 },
      { label: "Downtime", width: 58 },
      { label: "Incidents", width: 45 },
      { label: "MTTR", width: 55 },
      { label: "Avg", width: 48 },
      { label: "P95", width: 48 },
    ];
    const drawHeader = () => {
      let x = doc.page.margins.left;
      const top = doc.y;
      doc.fontSize(7).fillColor("#555555");
      for (const column of columns) {
        doc.text(column.label, x, top, { width: column.width, lineBreak: false });
        x += column.width;
      }
      doc.moveDown(0.2);
      doc.moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).strokeColor("#dddddd").stroke();
      doc.moveDown(0.2);
    };
    drawHeader();
    for (const monitor of report.monitors) {
      if (doc.y > doc.page.height - 80) {
        doc.addPage();
        if (fontPath) doc.font("Body");
        drawHeader();
      }
      const values = [
        monitor.name,
        monitor.uptimePercent === null ? "No data" : `${monitor.uptimePercent.toFixed(2)}%`,
        monitor.adjustedUptime === null ? "No data" : `${monitor.adjustedUptime.toFixed(2)}%`,
        formatDuration(monitor.downtimeSeconds),
        String(monitor.incidents),
        formatDuration(monitor.mttrSeconds),
        formatMs(monitor.averageResponseMs),
        formatMs(monitor.p95ResponseMs),
      ];
      const top = doc.y;
      let x = doc.page.margins.left;
      doc.fontSize(7).fillColor("#111111");
      values.forEach((value, index) => {
        doc.text(value, x, top, { width: columns[index]!.width, lineBreak: false, ellipsis: true });
        x += columns[index]!.width;
      });
      doc.y = top + 14;
    }

    if (report.sla.length > 0) {
      doc.addPage();
      if (fontPath) doc.font("Body");
      doc.fontSize(11).text("SLA policy evaluation");
      doc.moveDown(0.5);
      for (const evaluation of report.sla) {
        doc.fontSize(9).fillColor("#111111").text(evaluation.policy.name, { continued: false });
        doc.fontSize(8).fillColor("#555555").text(
          `Target ${evaluation.targetPercent}% · Actual ${formatPercent(evaluation.actualUptime, 3)} · Adjusted ${formatPercent(
            evaluation.adjustedUptime,
            3,
          )} · Budget ${formatDuration(evaluation.allowedDowntimeSeconds)} · Remaining ${formatDuration(
            evaluation.remainingBudgetSeconds,
          )} · ${evaluation.status.replaceAll("_", " ")}`,
        );
        doc.moveDown(0.6);
      }
    }

    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i);
      doc
        .fontSize(7)
        .fillColor("#888888")
        .text(`PulseWatch · page ${i + 1} of ${pages.count}`, doc.page.margins.left, doc.page.height - 24, {
          align: "right",
          width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
        });
    }
    doc.end();
  });
}
