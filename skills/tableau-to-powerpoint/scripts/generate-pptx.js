#!/usr/bin/env node
/**
 * generate-pptx.js
 *
 * Standalone script that reads a JSON configuration and produces a PowerPoint
 * presentation with editable charts styled to match Tableau's visual language.
 *
 * Usage:  node generate-pptx.js <config.json>
 *
 * The JSON config schema:
 * {
 *   "outputPath": "path/to/output.pptx",
 *   "title": "Optional presentation title for a title slide",
 *   "slides": [
 *     {
 *       "title": "Strong declarative chart title",
 *       "subtitle": "Optional subtitle or source line",
 *       "chartType": "bar" | "column" | "line" | "pie" | "doughnut" | "scatter" | "stackedBar" | "stackedColumn" | "divergingBar" | "image",
 *       "data": [{ "name": "Series", "labels": ["A","B"], "values": [10,20] }],
 *       "colors": ["4E79A7", "F28E2B"],
 *       "imagePath": "path/to/image.png",
 *       "showLegend": true,
 *       "showDataLabels": false,
 *       "showPercent": false,
 *       "charts": [                              // Optional: multiple charts on one slide
 *         {
 *           "chartType": "bar",
 *           "title": "Per-chart title (8-10pt)",
 *           "data": [...],
 *           "colors": [...],
 *           "x": 0.3, "y": 1.6, "w": 6.2, "h": 5.1  // Position on slide
 *         }
 *       ]
 *     }
 *   ]
 * }
 */

const fs = require("fs");
const path = require("path");

// ---------------------------------------------------------------------------
// Resolve pptxgenjs – try local node_modules first, then global
// ---------------------------------------------------------------------------
let PptxGenJS;
try {
  PptxGenJS = require("pptxgenjs");
} catch {
  console.error(
    "ERROR: pptxgenjs is not installed.\n" +
      "Run: npm install pptxgenjs   (in the project directory)"
  );
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Tableau-inspired style constants
// ---------------------------------------------------------------------------
const STYLE = {
  bgColor: "FFFFFF",
  titleColor: "333333",
  titleFontSize: 16,
  titleFontFace: "Arial",
  subtitleColor: "999999",
  subtitleFontSize: 9,
  axisLabelColor: "666666",
  gridLineColor: "E6E6E6",
  gridLineSize: 0.5,
  defaultColors: [
    "4E79A7", "F28E2B", "E15759", "76B7B2", "59A14F",
    "EDC948", "B07AA1", "FF9DA7", "9C755F", "BAB0AC",
  ],
};

// ---------------------------------------------------------------------------
// Read & validate config
// ---------------------------------------------------------------------------
const configPath = process.argv[2];
if (!configPath) {
  console.error("Usage: node generate-pptx.js <config.json>");
  process.exit(1);
}

let config;
try {
  const raw = fs.readFileSync(path.resolve(configPath), "utf-8");
  config = JSON.parse(raw);
} catch (err) {
  console.error(`Failed to read config: ${err.message}`);
  process.exit(1);
}

if (!config.outputPath || !Array.isArray(config.slides)) {
  console.error("Config must contain 'outputPath' (string) and 'slides' (array).");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Build presentation
// ---------------------------------------------------------------------------
const pptx = new PptxGenJS();
pptx.layout = "LAYOUT_WIDE"; // 13.333 x 7.5 inches (16:9)

// Optional title slide
if (config.title) {
  const titleSlide = pptx.addSlide();
  titleSlide.background = { color: STYLE.bgColor };
  titleSlide.addText(config.title, {
    x: 0.5,
    y: 2.5,
    w: 12.33,
    h: 1.2,
    fontSize: 28,
    fontFace: STYLE.titleFontFace,
    color: STYLE.titleColor,
    bold: true,
    align: "center",
    valign: "middle",
  });
  if (config.subtitle) {
    titleSlide.addText(config.subtitle, {
      x: 0.5,
      y: 3.8,
      w: 12.33,
      h: 0.6,
      fontSize: 14,
      fontFace: STYLE.titleFontFace,
      color: STYLE.subtitleColor,
      align: "center",
      valign: "middle",
    });
  }
}

// ---------------------------------------------------------------------------
// Helper: resolve chart type enum
// ---------------------------------------------------------------------------
function resolveChartType(typeStr) {
  const map = {
    bar: pptx.charts.BAR,
    column: pptx.charts.BAR,
    line: pptx.charts.LINE,
    pie: pptx.charts.PIE,
    doughnut: pptx.charts.DOUGHNUT,
    scatter: pptx.charts.SCATTER,
    stackedbar: pptx.charts.BAR,
    stackedcolumn: pptx.charts.BAR,
    divergingbar: pptx.charts.BAR,
  };
  return map[(typeStr || "bar").toLowerCase()] || pptx.charts.BAR;
}

// ---------------------------------------------------------------------------
// Helper: build chart options per type
// ---------------------------------------------------------------------------
function buildChartOptions(slide) {
  const type = (slide.chartType || "bar").toLowerCase();
  const colors = slide.colors && slide.colors.length > 0
    ? slide.colors
    : STYLE.defaultColors;
  const showLegend = slide.showLegend !== undefined
    ? slide.showLegend
    : (slide.data && slide.data.length > 1);

  // Base options shared by all chart types
  const opts = {
    x: 0.5,
    y: 1.4,
    w: 12.33,
    h: 5.2,
    chartColors: colors,
    showLegend: showLegend,
    legendPos: "b",
    legendFontSize: 9,
    legendColor: STYLE.axisLabelColor,
    chartArea: { fill: { color: STYLE.bgColor }, roundedCorners: false },
  };

  // Type-specific options
  switch (type) {
    case "bar":
      Object.assign(opts, {
        barDir: "bar",
        barGrouping: "clustered",
        catAxisLabelColor: STYLE.axisLabelColor,
        catAxisLabelFontSize: 10,
        valAxisLabelColor: STYLE.axisLabelColor,
        valAxisLabelFontSize: 10,
        valGridLine: { color: STYLE.gridLineColor, size: STYLE.gridLineSize },
        catGridLine: { style: "none" },
        showValue: slide.showDataLabels || false,
        dataLabelPosition: "outEnd",
        dataLabelColor: STYLE.titleColor,
      });
      break;

    case "column":
      Object.assign(opts, {
        barDir: "col",
        barGrouping: "clustered",
        catAxisLabelColor: STYLE.axisLabelColor,
        catAxisLabelFontSize: 10,
        valAxisLabelColor: STYLE.axisLabelColor,
        valAxisLabelFontSize: 10,
        valGridLine: { color: STYLE.gridLineColor, size: STYLE.gridLineSize },
        catGridLine: { style: "none" },
        showValue: slide.showDataLabels || false,
        dataLabelPosition: "outEnd",
        dataLabelColor: STYLE.titleColor,
      });
      break;

    case "stackedbar":
      Object.assign(opts, {
        barDir: "bar",
        barGrouping: "stacked",
        catAxisLabelColor: STYLE.axisLabelColor,
        catAxisLabelFontSize: 10,
        valAxisLabelColor: STYLE.axisLabelColor,
        valAxisLabelFontSize: 10,
        valGridLine: { color: STYLE.gridLineColor, size: STYLE.gridLineSize },
        catGridLine: { style: "none" },
        showValue: slide.showDataLabels || false,
      });
      break;

    case "stackedcolumn":
      Object.assign(opts, {
        barDir: "col",
        barGrouping: "stacked",
        catAxisLabelColor: STYLE.axisLabelColor,
        catAxisLabelFontSize: 10,
        valAxisLabelColor: STYLE.axisLabelColor,
        valAxisLabelFontSize: 10,
        valGridLine: { color: STYLE.gridLineColor, size: STYLE.gridLineSize },
        catGridLine: { style: "none" },
        showValue: slide.showDataLabels || false,
      });
      break;

    case "line":
      Object.assign(opts, {
        lineSize: 2.5,
        lineSmooth: false,
        showMarker: true,
        lineDataSymbol: "circle",
        lineDataSymbolSize: 6,
        catAxisLabelColor: STYLE.axisLabelColor,
        catAxisLabelFontSize: 10,
        valAxisLabelColor: STYLE.axisLabelColor,
        valAxisLabelFontSize: 10,
        valGridLine: { color: STYLE.gridLineColor, size: STYLE.gridLineSize },
        catGridLine: { style: "none" },
        showValue: slide.showDataLabels || false,
      });
      break;

    case "pie":
      Object.assign(opts, {
        x: 2.5,
        y: 1.4,
        w: 8.33,
        h: 5.2,
        showPercent: slide.showPercent !== undefined ? slide.showPercent : true,
        showValue: slide.showDataLabels || false,
        showLegend: true,
        legendPos: "b",
        dataLabelColor: STYLE.titleColor,
      });
      break;

    case "doughnut":
      Object.assign(opts, {
        x: 2.5,
        y: 1.4,
        w: 8.33,
        h: 5.2,
        showPercent: slide.showPercent !== undefined ? slide.showPercent : true,
        showValue: slide.showDataLabels || false,
        showLegend: true,
        legendPos: "b",
        dataLabelColor: STYLE.titleColor,
      });
      break;

    case "divergingbar":
      Object.assign(opts, {
        barDir: "bar",
        barGrouping: "clustered",
        catAxisLabelColor: STYLE.axisLabelColor,
        catAxisLabelFontSize: 10,
        valAxisLabelColor: STYLE.axisLabelColor,
        valAxisLabelFontSize: 10,
        valGridLine: { color: STYLE.gridLineColor, size: STYLE.gridLineSize },
        catGridLine: { style: "none" },
        showValue: slide.showDataLabels || false,
        dataLabelPosition: "outEnd",
        dataLabelColor: STYLE.titleColor,
      });
      break;

    case "scatter":
      Object.assign(opts, {
        lineDataSymbol: "circle",
        lineDataSymbolSize: 8,
        showLine: false,
        catAxisLabelColor: STYLE.axisLabelColor,
        catAxisLabelFontSize: 10,
        valAxisLabelColor: STYLE.axisLabelColor,
        valAxisLabelFontSize: 10,
        valGridLine: { color: STYLE.gridLineColor, size: STYLE.gridLineSize },
        catGridLine: { color: STYLE.gridLineColor, size: STYLE.gridLineSize },
      });
      break;
  }

  return opts;
}

// ---------------------------------------------------------------------------
// Create each content slide
// ---------------------------------------------------------------------------
for (const slideCfg of config.slides) {
  const s = pptx.addSlide();
  s.background = { color: STYLE.bgColor };

  // Title
  if (slideCfg.title) {
    s.addText(slideCfg.title, {
      x: 0.5,
      y: 0.3,
      w: 12.33,
      h: 0.8,
      fontSize: STYLE.titleFontSize,
      fontFace: STYLE.titleFontFace,
      color: STYLE.titleColor,
      bold: true,
      valign: "top",
    });
  }

  const type = (slideCfg.chartType || "").toLowerCase();

  // Multi-chart slide: multiple charts positioned on one slide
  if (Array.isArray(slideCfg.charts) && slideCfg.charts.length > 0) {
    for (const chartCfg of slideCfg.charts) {
      const cType = (chartCfg.chartType || "bar").toLowerCase();
      if (cType === "image" && chartCfg.imagePath) {
        const imgOpts = {
          path: chartCfg.imagePath,
          x: chartCfg.x || 0.5, y: chartCfg.y || 1.4,
          w: chartCfg.w || 6.0, h: chartCfg.h || 4.0,
          sizing: { type: "contain", w: chartCfg.w || 6.0, h: chartCfg.h || 4.0 },
        };
        s.addImage(imgOpts);
      } else if (chartCfg.data && chartCfg.data.length > 0) {
        const chartType = resolveChartType(cType);
        const chartOpts = buildChartOptions(chartCfg);
        // Override position from per-chart config
        if (chartCfg.x !== undefined) chartOpts.x = chartCfg.x;
        if (chartCfg.y !== undefined) chartOpts.y = chartCfg.y;
        if (chartCfg.w !== undefined) chartOpts.w = chartCfg.w;
        if (chartCfg.h !== undefined) chartOpts.h = chartCfg.h;
        s.addChart(chartType, chartCfg.data, chartOpts);
      }
      // Per-chart title (smaller font for dashboard layouts)
      if (chartCfg.title) {
        s.addText(chartCfg.title, {
          x: chartCfg.x || 0.5,
          y: (chartCfg.y || 1.4) - 0.4,
          w: chartCfg.w || 6.0,
          h: 0.4,
          fontSize: 10,
          fontFace: STYLE.titleFontFace,
          color: STYLE.titleColor,
          bold: true,
          valign: "bottom",
        });
      }
    }
  } else if (type === "image" && slideCfg.imagePath) {
    // Image-only slide (fallback for complex visualizations)
    s.addImage({
      path: slideCfg.imagePath,
      x: 0.5,
      y: 1.4,
      w: 12.33,
      h: 5.2,
      sizing: { type: "contain", w: 12.33, h: 5.2 },
    });
  } else if (slideCfg.data && slideCfg.data.length > 0) {
    // Editable chart
    const chartType = resolveChartType(type);
    const chartOpts = buildChartOptions(slideCfg);
    s.addChart(chartType, slideCfg.data, chartOpts);
  }

  // Subtitle / source line
  if (slideCfg.subtitle) {
    s.addText(slideCfg.subtitle, {
      x: 0.5,
      y: 6.8,
      w: 12.33,
      h: 0.4,
      fontSize: STYLE.subtitleFontSize,
      fontFace: STYLE.titleFontFace,
      color: STYLE.subtitleColor,
      valign: "bottom",
    });
  }
}

// ---------------------------------------------------------------------------
// Save
//
// Output-path resolution (same rule as the rest of the plugin):
//   absolute outputPath as given -> relative outputPath under
//   $TABLEAU_PPTX_OUTPUT_DIR if set -> otherwise <home>/tableau-to-powerpoint.
// Never the OS temp dir. The directory is created if missing.
// ---------------------------------------------------------------------------
const os = require("os");
function resolveOutputPath(p) {
  if (path.isAbsolute(p)) return p;
  const baseDir =
    process.env.TABLEAU_PPTX_OUTPUT_DIR && process.env.TABLEAU_PPTX_OUTPUT_DIR.trim()
      ? process.env.TABLEAU_PPTX_OUTPUT_DIR.trim()
      : path.join(os.homedir(), "tableau-to-powerpoint");
  return path.join(baseDir, p);
}
const outputPath = resolveOutputPath(config.outputPath);
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
pptx
  .writeFile({ fileName: outputPath })
  .then(() => {
    console.log(`SUCCESS: ${outputPath}`);
  })
  .catch((err) => {
    console.error(`Failed to write PPTX: ${err.message}`);
    process.exit(1);
  });
