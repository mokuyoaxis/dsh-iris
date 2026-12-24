#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Iris 0.4 品牌横幅生成器（Direction A · Optical Studio V2）
// 构成：左侧 38 面尺规作图多三角形鸢尾花 + 中段 6 通道棱镜光谱折射桥 + 右侧 3D 倒角像素立体 IRIS 字标。
// 严格配色：全部色阶均直接取自工作台官方 6 色鸢尾光谱（#45317D/#6F69B8/#BB78AD/#E59B76/#ED9C91/#F0D09C）及其明暗变体。
// 零外部依赖；默认 `node scripts/gen-brand-0.4.mjs` 仅输出当前 alpha 阶段横幅到 docs/assets/logo/。
// 用法：
//   node scripts/gen-brand-0.4.mjs                 # 默认 --stage alpha（写入 iris-0.4-alpha-banner{,-dark}.svg）
//   node scripts/gen-brand-0.4.mjs --stage beta    # 写入 iris-0.4-beta-banner{,-dark}.svg
//   node scripts/gen-brand-0.4.mjs --stage ga      # 写入 iris-0.4-{air,banner,spectrum}{,-dark}.svg
//   node scripts/gen-brand-0.4.mjs --all           # 写入全部阶段

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DEFAULT_OUT = path.join(REPO_ROOT, 'docs', 'assets', 'logo');

export const SPECTRUM = {
  indigo: '#45317D',
  violet: '#6F69B8',
  orchid: '#BB78AD',
  peach: '#E59B76',
  coral: '#ED9C91',
  gold: '#F0D09C',
};

export const SPECTRUM_LIST = [
  SPECTRUM.indigo,
  SPECTRUM.violet,
  SPECTRUM.orchid,
  SPECTRUM.peach,
  SPECTRUM.coral,
  SPECTRUM.gold,
];

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return '#' + [r, g, b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('');
}

export function mixHex(c1, c2, t) {
  const [r1, g1, b1] = hexToRgb(c1);
  const [r2, g2, b2] = hexToRgb(c2);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

const tint = (c, amount) => mixHex(c, '#ffffff', amount);
const shade = (c, amount) => mixHex(c, '#000000', amount);

const fmt = (n) => Number(n.toFixed(2));
const rect = (x, y, w, h, fill, op = 1, rx = 0) =>
  `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"${rx ? ` rx="${fmt(rx)}"` : ''} fill="${fill}"${op < 1 ? ` opacity="${fmt(op)}"` : ''}/>`;
const stopList = (pairs) =>
  pairs
    .map(([offset, color, op]) =>
      `<stop offset="${offset}" stop-color="${color}"${op !== undefined ? ` stop-opacity="${op}"` : ''}/>`
    )
    .join('');

function escapeXml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function makeRand(seed = 4096) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function star4Path(cx, cy, rOuter, rInner) {
  return (
    `M${fmt(cx)} ${fmt(cy - rOuter)} ` +
    `C${fmt(cx + rInner * 0.45)} ${fmt(cy - rInner * 1.15)} ${fmt(cx + rInner * 1.15)} ${fmt(cy - rInner * 0.45)} ${fmt(cx + rOuter)} ${fmt(cy)} ` +
    `C${fmt(cx + rInner * 1.15)} ${fmt(cy + rInner * 0.45)} ${fmt(cx + rInner * 0.45)} ${fmt(cy + rInner * 1.15)} ${fmt(cx)} ${fmt(cy + rOuter)} ` +
    `C${fmt(cx - rInner * 0.45)} ${fmt(cy + rInner * 1.15)} ${fmt(cx - rInner * 1.15)} ${fmt(cy + rInner * 0.45)} ${fmt(cx - rOuter)} ${fmt(cy)} ` +
    `C${fmt(cx - rInner * 1.15)} ${fmt(cy - rInner * 0.45)} ${fmt(cx - rInner * 0.45)} ${fmt(cy - rInner * 1.15)} ${fmt(cx)} ${fmt(cy - rOuter)} Z`
  );
}

// 1. 尺规作图 38 面多三角形鸢尾花顶点与分面表
const V = {
  tApex: [0, -56],
  tMid: [0, -25],
  hTop: [0, -10],
  hCen: [0, 2],
  hBot: [0, 15],
  fMid: [0, 29],
  fTip: [0, 47],
  sBot: [0, 56],

  csL: [-13, -27], csR: [13, -27],
  cwL: [-7, -7],   cwR: [7, -7],

  usTipL: [-33, -38],  usTipR: [33, -38],
  usCrestL: [-18, -24], usCrestR: [18, -24],
  usMidL: [-23, -10],  usMidR: [23, -10],
  usOutL: [-39, -15],  usOutR: [39, -15],

  flBaseL: [-8, 8],    flBaseR: [8, 8],
  flShL: [-23, 0],     flShR: [23, 0],
  flPeakL: [-49, 9],   flPeakR: [49, 9],
  flTipL: [-42, 31],   flTipR: [42, 31],
  flInL: [-22, 21],    flInR: [22, 21],
  flFoldL: [-29, 36],  flFoldR: [29, 36],

  cfL: [-14, 22],      cfR: [14, 22],

  cxTipL: [-26, 44],   cxTipR: [26, 44],
  cxUpL: [-17, 36],    cxUpR: [17, 36],
  cxInL: [-10, 43],    cxInR: [10, 43],

  hL: [-6.5, 2],       hR: [6.5, 2],
};

const IRIS_TRIANGLES = [
  ['cxTipL', 'cxUpL', 'cxInL', 'calyxL1', false],
  ['cxTipL', 'cxInL', 'sBot', 'calyxL2', true],
  ['fTip', 'cxInL', 'sBot', 'calyxCL', false],
  ['cxTipR', 'cxInR', 'cxUpR', 'calyxR1', false],
  ['cxTipR', 'sBot', 'cxInR', 'calyxR2', true],
  ['fTip', 'sBot', 'cxInR', 'calyxCR', false],

  ['usTipL', 'usCrestL', 'usMidL', 'usL1', true],
  ['usTipL', 'usMidL', 'usOutL', 'usL2', false],
  ['usCrestL', 'cwL', 'usMidL', 'usL3', false],
  ['usOutL', 'usMidL', 'flShL', 'usL4', true],
  ['usTipR', 'usMidR', 'usCrestR', 'usR1', true],
  ['usTipR', 'usOutR', 'usMidR', 'usR2', false],
  ['usCrestR', 'usMidR', 'cwR', 'usR3', false],
  ['usOutR', 'flShR', 'usMidR', 'usR4', true],

  ['tApex', 'csL', 'tMid', 'csL1', true],
  ['tApex', 'tMid', 'csR', 'csR1', false],
  ['csL', 'cwL', 'tMid', 'csL2', false],
  ['csR', 'tMid', 'cwR', 'csR2', true],
  ['tMid', 'cwL', 'hTop', 'csL3', true],
  ['tMid', 'hTop', 'cwR', 'csR3', false],

  ['flBaseL', 'flShL', 'flPeakL', 'flL1', true],
  ['flBaseL', 'flPeakL', 'flInL', 'flL2', false],
  ['flPeakL', 'flTipL', 'flInL', 'flL3', true],
  ['flTipL', 'flFoldL', 'flInL', 'flL4', false],
  ['flBaseR', 'flPeakR', 'flShR', 'flR1', true],
  ['flBaseR', 'flInR', 'flPeakR', 'flR2', false],
  ['flPeakR', 'flInR', 'flTipR', 'flR3', true],
  ['flTipR', 'flInR', 'flFoldR', 'flR4', false],

  ['hBot', 'flBaseL', 'cfL', 'cfL1', false],
  ['hBot', 'cfR', 'flBaseR', 'cfR1', false],
  ['hBot', 'cfL', 'fMid', 'cfL2', true],
  ['hBot', 'fMid', 'cfR', 'cfR2', false],
  ['fMid', 'cfL', 'fTip', 'cfL3', false],
  ['fMid', 'fTip', 'cfR', 'cfR3', true],

  ['hTop', 'hL', 'hCen', 'heartTL', true],
  ['hTop', 'hCen', 'hR', 'heartTR', true],
  ['hCen', 'hL', 'hBot', 'heartBL', true],
  ['hCen', 'hBot', 'hR', 'heartBR', true],
];

function facetColors({ stage, dark }) {
  const { indigo, violet, orchid, peach, coral, gold } = SPECTRUM;
  const isAlpha = stage === 'alpha';
  const isBeta = stage === 'beta';

  if (dark) {
    if (isAlpha) {
      return {
        calyxL1: shade(indigo, 0.16), calyxL2: indigo, calyxCL: shade(indigo, 0.24),
        calyxR1: shade(indigo, 0.10), calyxR2: mixHex(indigo, violet, 0.35), calyxCR: indigo,
        usL1: tint(violet, 0.46), usL2: violet, usL3: mixHex(indigo, violet, 0.65), usL4: indigo,
        usR1: tint(violet, 0.34), usR2: mixHex(violet, orchid, 0.28), usR3: violet, usR4: indigo,
        csL1: tint(violet, 0.72), csR1: tint(violet, 0.52), csL2: tint(violet, 0.30), csR2: violet, csL3: violet, csR3: indigo,
        flL1: tint(violet, 0.24), flL2: violet, flL3: mixHex(indigo, violet, 0.5), flL4: indigo,
        flR1: tint(violet, 0.30), flR2: mixHex(violet, orchid, 0.35), flR3: mixHex(indigo, orchid, 0.45), flR4: indigo,
        cfL1: violet, cfR1: mixHex(violet, orchid, 0.25), cfL2: tint(violet, 0.22), cfR2: violet, cfL3: indigo, cfR3: mixHex(indigo, violet, 0.5),
        heartTL: tint(gold, 0.80), heartTR: gold, heartBL: peach, heartBR: coral,
      };
    }
    if (isBeta) {
      return {
        calyxL1: indigo, calyxL2: mixHex(indigo, violet, 0.35), calyxCL: shade(indigo, 0.14),
        calyxR1: mixHex(indigo, orchid, 0.35), calyxR2: mixHex(indigo, violet, 0.45), calyxCR: indigo,
        usL1: tint(violet, 0.56), usL2: tint(violet, 0.24), usL3: violet, usL4: mixHex(indigo, violet, 0.55),
        usR1: tint(orchid, 0.48), usR2: orchid, usR3: mixHex(violet, orchid, 0.65), usR4: violet,
        csL1: tint(violet, 0.84), csR1: tint(violet, 0.62), csL2: tint(violet, 0.42), csR2: tint(orchid, 0.26), csL3: violet, csR3: mixHex(violet, orchid, 0.45),
        flL1: tint(violet, 0.32), flL2: violet, flL3: mixHex(indigo, violet, 0.60), flL4: indigo,
        flR1: tint(orchid, 0.28), flR2: orchid, flR3: mixHex(orchid, coral, 0.38), flR4: mixHex(indigo, orchid, 0.55),
        cfL1: violet, cfR1: mixHex(violet, orchid, 0.55), cfL2: tint(violet, 0.30), cfR2: orchid, cfL3: indigo, cfR3: mixHex(indigo, orchid, 0.48),
        heartTL: tint(gold, 0.82), heartTR: gold, heartBL: peach, heartBR: coral,
      };
    }
    return {
      calyxL1: indigo, calyxL2: mixHex(indigo, violet, 0.42), calyxCL: shade(indigo, 0.14),
      calyxR1: mixHex(indigo, orchid, 0.46), calyxR2: mixHex(violet, orchid, 0.45), calyxCR: indigo,
      usL1: tint(violet, 0.58), usL2: tint(violet, 0.26), usL3: violet, usL4: mixHex(indigo, violet, 0.60),
      usR1: tint(orchid, 0.54), usR2: tint(coral, 0.24), usR3: orchid, usR4: mixHex(violet, orchid, 0.72),
      csL1: tint(gold, 0.86), csR1: tint(orchid, 0.62), csL2: tint(violet, 0.48), csR2: tint(coral, 0.34), csL3: violet, csR3: orchid,
      flL1: tint(violet, 0.34), flL2: violet, flL3: mixHex(indigo, violet, 0.58), flL4: indigo,
      flR1: tint(coral, 0.22), flR2: peach, flR3: gold, flR4: orchid,
      cfL1: violet, cfR1: orchid, cfL2: tint(violet, 0.34), cfR2: tint(orchid, 0.20), cfL3: indigo, cfR3: mixHex(indigo, orchid, 0.55),
      heartTL: tint(gold, 0.86), heartTR: gold, heartBL: peach, heartBR: coral,
    };
  }

  if (isAlpha) {
    return {
      calyxL1: indigo, calyxL2: shade(indigo, 0.14), calyxCL: indigo,
      calyxR1: mixHex(indigo, violet, 0.38), calyxR2: indigo, calyxCR: shade(indigo, 0.10),
      usL1: tint(violet, 0.30), usL2: violet, usL3: mixHex(indigo, violet, 0.55), usL4: indigo,
      usR1: tint(violet, 0.18), usR2: mixHex(violet, orchid, 0.32), usR3: violet, usR4: indigo,
      csL1: tint(violet, 0.52), csR1: tint(violet, 0.32), csL2: tint(violet, 0.16), csR2: violet, csL3: violet, csR3: indigo,
      flL1: violet, flL2: mixHex(indigo, violet, 0.55), flL3: indigo, flL4: shade(indigo, 0.16),
      flR1: mixHex(violet, orchid, 0.30), flR2: violet, flR3: mixHex(indigo, orchid, 0.42), flR4: indigo,
      cfL1: violet, cfR1: mixHex(indigo, violet, 0.65), cfL2: tint(violet, 0.14), cfR2: violet, cfL3: indigo, cfR3: mixHex(indigo, violet, 0.45),
      heartTL: tint(gold, 0.58), heartTR: gold, heartBL: peach, heartBR: coral,
    };
  }
  if (isBeta) {
    return {
      calyxL1: shade(indigo, 0.10), calyxL2: indigo, calyxCL: shade(indigo, 0.22),
      calyxR1: mixHex(indigo, orchid, 0.32), calyxR2: indigo, calyxCR: shade(indigo, 0.14),
      usL1: tint(violet, 0.32), usL2: violet, usL3: mixHex(indigo, violet, 0.52), usL4: indigo,
      usR1: tint(orchid, 0.24), usR2: orchid, usR3: mixHex(violet, orchid, 0.58), usR4: mixHex(indigo, orchid, 0.48),
      csL1: tint(violet, 0.56), csR1: tint(violet, 0.36), csL2: tint(violet, 0.20), csR2: orchid, csL3: violet, csR3: mixHex(indigo, orchid, 0.48),
      flL1: tint(violet, 0.12), flL2: violet, flL3: indigo, flL4: shade(indigo, 0.16),
      flR1: tint(orchid, 0.12), flR2: orchid, flR3: mixHex(orchid, coral, 0.42), flR4: mixHex(indigo, orchid, 0.45),
      cfL1: violet, cfR1: orchid, cfL2: tint(violet, 0.16), cfR2: mixHex(violet, orchid, 0.65), cfL3: indigo, cfR3: mixHex(indigo, orchid, 0.46),
      heartTL: tint(gold, 0.60), heartTR: gold, heartBL: peach, heartBR: coral,
    };
  }
  return {
    calyxL1: shade(indigo, 0.10), calyxL2: indigo, calyxCL: shade(indigo, 0.22),
    calyxR1: mixHex(indigo, orchid, 0.42), calyxR2: indigo, calyxCR: shade(indigo, 0.16),
    usL1: tint(violet, 0.34), usL2: violet, usL3: mixHex(indigo, violet, 0.55), usL4: indigo,
    usR1: tint(orchid, 0.24), usR2: coral, usR3: orchid, usR4: mixHex(indigo, orchid, 0.52),
    csL1: tint(violet, 0.54), csR1: tint(orchid, 0.34), csL2: tint(violet, 0.22), csR2: tint(coral, 0.14), csL3: violet, csR3: orchid,
    flL1: tint(violet, 0.14), flL2: violet, flL3: indigo, flL4: shade(indigo, 0.16),
    flR1: coral, flR2: peach, flR3: shade(gold, 0.06), flR4: orchid,
    cfL1: violet, cfR1: orchid, cfL2: tint(violet, 0.18), cfR2: mixHex(orchid, coral, 0.35), cfL3: indigo, cfR3: mixHex(indigo, orchid, 0.50),
    heartTL: tint(gold, 0.64), heartTR: gold, heartBL: peach, heartBR: coral,
  };
}

function renderTriangulatedIris({ stage, dark }) {
  const isAlpha = stage === 'alpha';
  const isBeta = stage === 'beta';
  const palette = facetColors({ stage, dark });

  const guideInk = dark ? tint(SPECTRUM.violet, 0.52) : SPECTRUM.indigo;
  const wireInk = dark ? tint(SPECTRUM.violet, 0.64) : SPECTRUM.indigo;
  const bevelInk = dark ? '#ffffff' : SPECTRUM.indigo;

  const guideOp = isAlpha ? (dark ? 0.34 : 0.26) : isBeta ? (dark ? 0.18 : 0.14) : (dark ? 0.14 : 0.11);
  let drafting = `<g fill="none" stroke="${guideInk}" stroke-opacity="${guideOp}" stroke-width="0.68">
    <circle cx="0" cy="0" r="25" stroke-dasharray="2.5 3.2"/>
    <circle cx="0" cy="0" r="56" stroke-dasharray="${isAlpha ? '3.5 3.5' : '2 4.5'}"/>
    <line x1="0" y1="-63" x2="0" y2="63"/>
    <line x1="-60" y1="2" x2="60" y2="2"/>
    <line x1="-46" y1="-44" x2="46" y2="48"/>
    <line x1="46" y1="-44" x2="-46" y2="48"/>
  </g>`;

  if (isAlpha) {
    drafting += `<g fill="none" stroke="${dark ? SPECTRUM.gold : SPECTRUM.violet}" stroke-opacity="${dark ? 0.28 : 0.22}" stroke-width="0.65">
      <path d="M-24 -52 A56 56 0 0 1 24 -52"/>
      <path d="M-54 -14 A56 56 0 0 0 -36 44"/>
      <path d="M54 -14 A56 56 0 0 1 36 44"/>
      <line x1="-33" y1="-38" x2="33" y2="-38" stroke-dasharray="2 3"/>
      <line x1="-49" y1="9" x2="49" y2="9" stroke-dasharray="2 3"/>
    </g>`;
  }

  let facets = '';
  for (const [k1, k2, k3, role, keepInAlpha] of IRIS_TRIANGLES) {
    const [x1, y1] = V[k1];
    const [x2, y2] = V[k2];
    const [x3, y3] = V[k3];
    const pts = `${x1},${y1} ${x2},${y2} ${x3},${y3}`;
    const isHeart = role.startsWith('heart');
    const color = palette[role];

    if (isAlpha) {
      const fillOp = isHeart ? 0.98 : keepInAlpha ? (dark ? 0.44 : 0.36) : (dark ? 0.14 : 0.10);
      const stroke = isHeart ? tint(SPECTRUM.gold, 0.72) : wireInk;
      const strokeOp = isHeart ? 0.75 : (dark ? 0.72 : 0.58);
      facets += `<polygon points="${pts}" fill="${color}" fill-opacity="${fillOp}" stroke="${stroke}" stroke-width="${isHeart ? 0.65 : 0.85}" stroke-opacity="${strokeOp}" stroke-linejoin="round"/>`;
    } else if (isBeta) {
      const stroke = isHeart ? (dark ? tint(SPECTRUM.gold, 0.75) : SPECTRUM.peach) : bevelInk;
      const strokeOp = isHeart ? 0.45 : (dark ? 0.24 : 0.22);
      facets += `<polygon points="${pts}" fill="${color}" fill-opacity="0.96" stroke="${stroke}" stroke-width="0.58" stroke-opacity="${strokeOp}" stroke-linejoin="round"/>`;
    } else {
      const stroke = isHeart ? (dark ? '#ffffff' : SPECTRUM.peach) : bevelInk;
      const strokeOp = isHeart ? 0.55 : (dark ? 0.25 : 0.24);
      facets += `<polygon points="${pts}" fill="${color}" stroke="${stroke}" stroke-width="0.60" stroke-opacity="${strokeOp}" stroke-linejoin="round"/>`;
    }
  }

  const keyNodes = ['tApex', 'usTipL', 'usTipR', 'flPeakL', 'flPeakR', 'flTipL', 'flTipR', 'sBot'];
  const nodeColor = dark ? tint(SPECTRUM.gold, 0.55) : SPECTRUM.indigo;
  const nodeOp = isAlpha ? (dark ? 0.86 : 0.76) : isBeta ? (dark ? 0.46 : 0.36) : (dark ? 0.38 : 0.28);
  let nodes = '';
  for (const k of keyNodes) {
    const [x, y] = V[k];
    const r = isAlpha ? 1.55 : 1.15;
    nodes += `<circle cx="${x}" cy="${y}" r="${r}" fill="${nodeColor}" opacity="${nodeOp}"/>`;
  }

  return `<g>${drafting}${facets}${nodes}</g>`;
}

// 2. 3D 倒角像素立体 IRIS 字标（22×7 像素矩阵 + 双层地面投影 + 6 色光谱横向过渡）
const PIXEL_GLYPHS = {
  I: ['111', '010', '010', '010', '010', '010', '111'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
};

function buildIrisPixelCells() {
  const letters = ['I', 'R', 'I', 'S'];
  const cells = [];
  let colOffset = 0;
  for (const ch of letters) {
    const grid = PIXEL_GLYPHS[ch];
    grid.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '1') cells.push({ col: colOffset + c, row: r });
      }
    });
    colOffset += grid[0].length + 2;
  }
  return { cells, totalCols: colOffset - 2, totalRows: 7 };
}

const IRIS_PIXEL_DATA = buildIrisPixelCells();

function samplePalette(stops, t) {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(scaled));
  return mixHex(stops[i], stops[i + 1], scaled - i);
}

function renderBeveledPixelIris(url, { id, stage, dark }) {
  const isAlpha = stage === 'alpha';
  const isBeta = stage === 'beta';
  const pitch = 14.0;
  const face = 12.2;
  const extrude = isAlpha ? 2.4 : isBeta ? 2.7 : 3.0;

  const faceStops = dark
    ? isAlpha
      ? [tint(SPECTRUM.indigo, 0.34), tint(SPECTRUM.violet, 0.28), tint(SPECTRUM.violet, 0.42), tint(SPECTRUM.orchid, 0.28)]
      : isBeta
      ? [tint(SPECTRUM.indigo, 0.30), tint(SPECTRUM.violet, 0.22), tint(SPECTRUM.orchid, 0.16), SPECTRUM.peach, SPECTRUM.coral]
      : [tint(SPECTRUM.indigo, 0.30), tint(SPECTRUM.violet, 0.20), tint(SPECTRUM.orchid, 0.12), SPECTRUM.peach, SPECTRUM.coral, SPECTRUM.gold]
    : isAlpha
    ? [SPECTRUM.indigo, SPECTRUM.violet, mixHex(SPECTRUM.violet, SPECTRUM.orchid, 0.45), SPECTRUM.violet]
    : isBeta
    ? [SPECTRUM.indigo, SPECTRUM.violet, SPECTRUM.orchid, SPECTRUM.peach, mixHex(SPECTRUM.coral, SPECTRUM.peach, 0.5)]
    : [SPECTRUM.indigo, SPECTRUM.violet, SPECTRUM.orchid, SPECTRUM.peach, SPECTRUM.coral, mixHex(SPECTRUM.gold, SPECTRUM.peach, 0.24)];

  const { cells, totalCols, totalRows } = IRIS_PIXEL_DATA;
  const totalW = (totalCols - 1) * pitch + face;
  const totalH = (totalRows - 1) * pitch + face;

  const guideInk = dark ? tint(SPECTRUM.violet, 0.48) : SPECTRUM.indigo;
  const guides = isAlpha
    ? `<g fill="none" stroke="${guideInk}" stroke-opacity="${dark ? 0.24 : 0.18}" stroke-width="0.7">
        <line x1="-10" y1="0" x2="${fmt(totalW + 14)}" y2="0" stroke-dasharray="3 4"/>
        <line x1="-10" y1="${fmt(totalH)}" x2="${fmt(totalW + 14)}" y2="${fmt(totalH)}" stroke-dasharray="3 4"/>
      </g>`
    : '';

  const shadowColor = dark ? shade(SPECTRUM.indigo, 0.88) : shade(SPECTRUM.indigo, 0.48);
  const shOpFar = dark ? 0.36 : 0.12;
  const shOpNear = dark ? 0.56 : 0.24;
  let farShadows = '';
  let nearShadows = '';
  for (const { col, row } of cells) {
    const x = col * pitch;
    const y = row * pitch;
    farShadows += `<rect x="${fmt(x + extrude + 5.2)}" y="${fmt(y + extrude + 6.0)}" width="${face}" height="${face}" rx="1.6"/>`;
    nearShadows += `<rect x="${fmt(x + extrude + 2.2)}" y="${fmt(y + extrude + 2.8)}" width="${face}" height="${face}" rx="1.1"/>`;
  }

  let cubes = '';
  for (const { col, row } of cells) {
    const x = col * pitch;
    const y = row * pitch;
    const t = col / (totalCols - 1);
    let c = samplePalette(faceStops, t);
    if (row <= 1) c = tint(c, dark ? 0.08 : 0.06);
    if (row >= 5) c = shade(c, dark ? 0.06 : 0.05);
    if (isAlpha && ((col === 21 && row === 0) || (col === 17 && row === 6))) {
      c = dark ? SPECTRUM.gold : mixHex(SPECTRUM.gold, SPECTRUM.peach, 0.22);
    }
    const op = isAlpha && (row === 2 || row === 4) && (col === 5 || col === 13) ? 0.78 : 1;
    cubes += `<use xlink:href="#${id}cube" transform="translate(${fmt(x)} ${fmt(y)})" color="${c}"${op < 1 ? ` opacity="${op}"` : ''}/>`;
  }

  let motes = '';
  const moteList = isAlpha
    ? [
        [-14, 18, 0.42, SPECTRUM.violet, 0.72],
        [-22, 66, 0.36, SPECTRUM.gold, 0.80],
        [totalW + 10, 8, 0.40, SPECTRUM.gold, 0.85],
        [totalW + 18, 52, 0.32, SPECTRUM.orchid, 0.60],
      ]
    : isBeta
    ? [
        [-12, 22, 0.36, SPECTRUM.violet, 0.62],
        [totalW + 10, 12, 0.38, SPECTRUM.peach, 0.78],
      ]
    : [
        [totalW + 11, 10, 0.36, SPECTRUM.gold, 0.82],
      ];

  for (const [mx, my, ms, mc, mop] of moteList) {
    motes += `<use xlink:href="#${id}cube" transform="translate(${fmt(mx)} ${fmt(my)}) scale(${ms})" color="${mc}" opacity="${mop}"/>`;
  }

  const starAccent = `<path d="${star4Path(totalW + 16, totalH - 6, 8.2, 2.2)}" fill="${url('spark')}"/>`;

  return `<g>
    ${guides}
    <g fill="${shadowColor}" opacity="${shOpFar}">${farShadows}</g>
    <g fill="${shadowColor}" opacity="${shOpNear}">${nearShadows}</g>
    ${cubes}
    ${motes}
    ${starAccent}
  </g>`;
}

// 3. 光圈刻度环、6 通道棱镜桥、取景框与背景层
function renderApertureRing(url, { stage, dark, air }) {
  const R = 68;
  const RtickIn = 72;
  const RtickOut = 75.5;
  const RmajorOut = 79;
  const isAlpha = stage === 'alpha';
  const isBeta = stage === 'beta';

  const tickInk = dark ? tint(SPECTRUM.violet, 0.48) : SPECTRUM.indigo;
  let ticks = '';
  const count = air ? 24 : 36;
  for (let i = 0; i < count; i++) {
    const deg = (i * 360) / count;
    if (!isAlpha && (deg <= 18 || deg >= 342)) continue;
    const rad = (deg * Math.PI) / 180;
    const isMajor = i % (count / 4) === 0;
    const r2 = isMajor ? RmajorOut : RtickOut;
    const op = isAlpha
      ? (isMajor ? (dark ? 0.56 : 0.46) : (dark ? 0.28 : 0.22))
      : isBeta
      ? (isMajor ? (dark ? 0.62 : 0.48) : (dark ? 0.24 : 0.18))
      : (isMajor ? (dark ? 0.52 : 0.42) : (dark ? 0.20 : 0.15));
    const sw = isMajor ? 1.2 : 0.8;
    ticks += `<line x1="${fmt(Math.cos(rad) * RtickIn)}" y1="${fmt(Math.sin(rad) * RtickIn)}" x2="${fmt(Math.cos(rad) * r2)}" y2="${fmt(Math.sin(rad) * r2)}" stroke="${tickInk}" stroke-opacity="${op}" stroke-width="${sw}" stroke-linecap="round"/>`;
  }

  const arcAngle = isAlpha ? 44 : 38;
  const ax = fmt(R * Math.cos((arcAngle * Math.PI) / 180));
  const ay = fmt(R * Math.sin((arcAngle * Math.PI) / 180));

  let mainRings = '';
  if (isAlpha) {
    mainRings = `
      <circle cx="0" cy="0" r="${R}" fill="none" stroke="${url('ringL')}" stroke-width="1.25" stroke-dasharray="5 4" stroke-opacity="${dark ? 0.78 : 0.68}"/>
      <circle cx="0" cy="0" r="${R - 6}" fill="none" stroke="${tickInk}" stroke-width="0.65" stroke-dasharray="1.5 4" stroke-opacity="${dark ? 0.34 : 0.26}"/>
      <circle cx="${-R}" cy="0" r="2.3" fill="${dark ? tint(SPECTRUM.violet, 0.35) : SPECTRUM.violet}"/>
      <circle cx="${R}" cy="0" r="2.5" fill="${SPECTRUM.gold}"/>
      <circle cx="${R}" cy="0" r="5.5" fill="none" stroke="${SPECTRUM.gold}" stroke-width="0.85" stroke-opacity="0.55"/>
    `;
  } else if (isBeta) {
    mainRings = `
      <circle cx="0" cy="0" r="${R}" fill="none" stroke="${url('ringFull')}" stroke-width="1.45" stroke-opacity="${dark ? 0.78 : 0.68}"/>
      <circle cx="0" cy="0" r="${R - 5.5}" fill="none" stroke="${url('ringFull')}" stroke-width="0.6" stroke-opacity="${dark ? 0.25 : 0.19}"/>
      <circle cx="${-R}" cy="0" r="2.6" fill="${dark ? tint(SPECTRUM.violet, 0.28) : SPECTRUM.violet}"/>
      <circle cx="${R}" cy="0" r="2.6" fill="${SPECTRUM.peach}"/>
      <circle cx="${-R}" cy="0" r="5.5" fill="none" stroke="${SPECTRUM.violet}" stroke-width="0.85" stroke-opacity="0.48"/>
      <circle cx="${R}" cy="0" r="5.5" fill="none" stroke="${SPECTRUM.peach}" stroke-width="0.85" stroke-opacity="0.52"/>
    `;
  } else {
    mainRings = `
      <circle cx="0" cy="0" r="${R}" fill="none" stroke="${url('ringFull')}" stroke-width="0.65" stroke-opacity="${dark ? 0.24 : 0.18}"/>
      <path d="M-${ax} ${ay} A${R} ${R} 0 0 1 -${ax} -${ay}" fill="none" stroke="${url('ringL')}" stroke-width="1.75" stroke-linecap="round"/>
      <path d="M${ax} -${ay} A${R} ${R} 0 0 1 ${ax} ${ay}" fill="none" stroke="${url('ringR')}" stroke-width="1.75" stroke-linecap="round"/>
      <circle cx="${-R}" cy="0" r="2.5" fill="${dark ? tint(SPECTRUM.violet, 0.30) : SPECTRUM.violet}" opacity="0.92"/>
      <circle cx="${R}" cy="0" r="2.6" fill="${SPECTRUM.gold}" opacity="0.96"/>
    `;
  }

  return `<g>
    <circle cx="0" cy="0" r="${R + 10}" fill="${url('halo')}"/>
    ${ticks}
    ${mainRings}
  </g>`;
}

function renderPrismBridge(url, { stage, dark, xStart, xEnd, cy }) {
  const isAlpha = stage === 'alpha';
  const isBeta = stage === 'beta';

  const channelMode = (i) => {
    if (isAlpha) return i === 1 || i === 5 ? 'active' : 'blueprint';
    if (isBeta) return i <= 4 ? 'active' : 'emerging';
    return 'active';
  };

  const displayColors = dark
    ? [tint(SPECTRUM.indigo, 0.36), tint(SPECTRUM.violet, 0.20), tint(SPECTRUM.orchid, 0.12), SPECTRUM.peach, SPECTRUM.coral, SPECTRUM.gold]
    : [SPECTRUM.indigo, SPECTRUM.violet, SPECTRUM.orchid, SPECTRUM.peach, SPECTRUM.coral, shade(SPECTRUM.gold, 0.16)];

  const dx = xEnd - xStart;
  const cx1 = xStart + dx * 0.42;
  const cx2 = xStart + dx * 0.56;

  const prismEntry = `<g>
    <ellipse cx="${fmt(xStart + 12)}" cy="${fmt(cy)}" rx="26" ry="20" fill="${url('prismGlow')}" opacity="${isAlpha ? 0.34 : 0.70}"/>
    <path d="M${fmt(xStart - 2)} ${fmt(cy - 17)} Q${fmt(xStart + 8)} ${fmt(cy)} ${fmt(xStart - 2)} ${fmt(cy + 17)}" fill="none" stroke="${dark ? tint(SPECTRUM.gold, 0.38) : SPECTRUM.violet}" stroke-width="1.05" stroke-opacity="${isAlpha ? 0.42 : 0.55}" stroke-linecap="round"/>
  </g>`;

  let rays = '';
  for (let i = 0; i < 6; i++) {
    const offsetIndex = i - 2.5;
    const y0 = cy + offsetIndex * 4.4;
    const y1 = cy + offsetIndex * 15.8;
    const d = `M${fmt(xStart + 4)} ${fmt(y0)} C${fmt(cx1)} ${fmt(y0)} ${fmt(cx2)} ${fmt(y1)} ${fmt(xEnd)} ${fmt(y1)}`;
    const color = displayColors[i];
    const mode = channelMode(i);

    const diamond = (x, y, r, fill, stroke, op = 1) =>
      `<polygon points="${fmt(x)},${fmt(y - r)} ${fmt(x + r)},${fmt(y)} ${fmt(x)},${fmt(y + r)} ${fmt(x - r)},${fmt(y)}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="0.85"` : ''} opacity="${op}"/>`;

    if (mode === 'blueprint') {
      rays += `<path d="${d}" fill="none" stroke="${color}" stroke-width="0.95" stroke-dasharray="3 4" stroke-opacity="${dark ? 0.34 : 0.28}" stroke-linecap="round"/>`;
      rays += diamond(xEnd, y1, 2.2, 'none', color, dark ? 0.44 : 0.38);
    } else if (mode === 'emerging') {
      rays += `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.25" stroke-dasharray="7 3.5" stroke-opacity="${dark ? 0.62 : 0.56}" stroke-linecap="round"/>`;
      rays += diamond(xEnd, y1, 2.6, color, '', 0.58);
    } else {
      rays += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${dark ? 3.8 : 2.9}" stroke-opacity="${dark ? 0.15 : 0.11}" stroke-linecap="round"/>`;
      rays += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${stage === 'ga' ? 1.65 : 1.50}" stroke-opacity="${dark ? 0.90 : 0.84}" stroke-linecap="round"/>`;
      rays += diamond(xEnd, y1, stage === 'ga' ? 2.8 : 2.4, color, '', 0.95);
      const t = 0.24 + ((i * 19) % 50) / 100;
      const omt = 1 - t;
      const px = omt ** 3 * (xStart + 4) + 3 * omt ** 2 * t * cx1 + 3 * omt * t ** 2 * cx2 + t ** 3 * xEnd;
      const py = omt ** 3 * y0 + 3 * omt ** 2 * t * y0 + 3 * omt * t ** 2 * y1 + t ** 3 * y1;
      rays += `<circle cx="${fmt(px)}" cy="${fmt(py)}" r="1.35" fill="${dark ? '#ffffff' : tint(color, 0.55)}" opacity="${dark ? 0.74 : 0.66}"/>`;
    }
  }

  const gaGlints =
    stage === 'ga'
      ? `<g>
          <path d="${star4Path(xStart + 40, cy - 28, 3.5, 0.95)}" fill="${dark ? tint(SPECTRUM.violet, 0.55) : SPECTRUM.violet}" opacity="${dark ? 0.62 : 0.45}"/>
          <path d="${star4Path(xEnd - 42, cy + 50, 3.1, 0.85)}" fill="${dark ? SPECTRUM.gold : SPECTRUM.peach}" opacity="${dark ? 0.68 : 0.52}"/>
          <circle cx="${fmt(xStart + 88)}" cy="${fmt(cy - 40)}" r="1.3" fill="${dark ? tint(SPECTRUM.orchid, 0.45) : SPECTRUM.orchid}" opacity="${dark ? 0.58 : 0.42}"/>
        </g>`
      : '';

  return `<g>${prismEntry}${rays}${gaGlints}</g>`;
}

function renderViewfinder({ stage, tier, dark, H }) {
  const isAlpha = stage === 'alpha';
  const isBeta = stage === 'beta';
  const inkL = dark ? tint(SPECTRUM.violet, 0.45) : SPECTRUM.indigo;
  const inkR = dark ? SPECTRUM.gold : shade(SPECTRUM.peach, 0.14);
  const op = isAlpha ? (dark ? 0.52 : 0.42) : isBeta ? (dark ? 0.46 : 0.36) : (dark ? 0.30 : 0.24);
  const arm = isAlpha ? 18 : isBeta ? 16 : 14;
  const sw = isAlpha ? 1.3 : 1.15;
  const padX = 20;
  const padY = 18;

  let out = `<g fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${op}">
    <path d="M${padX} ${padY + arm} V${padY} H${padX + arm}" stroke="${inkL}"/>
    <path d="M${1000 - padX - arm} ${padY} H${1000 - padX} V${padY + arm}" stroke="${inkR}"/>
    <path d="M${padX} ${H - padY - arm} V${H - padY} H${padX + arm}" stroke="${inkL}"/>
    <path d="M${1000 - padX - arm} ${H - padY} H${1000 - padX} V${H - padY - arm}" stroke="${inkR}"/>
  </g>`;

  if (isAlpha || isBeta) {
    const cy = H / 2;
    out += `<g stroke-width="1" stroke-opacity="${dark ? 0.34 : 0.26}" stroke-linecap="round">
      <line x1="20" y1="${cy}" x2="36" y2="${cy}" stroke="${inkL}"/>
      <line x1="964" y1="${cy}" x2="980" y2="${cy}" stroke="${inkR}"/>
      <line x1="500" y1="12" x2="500" y2="22" stroke="${dark ? SPECTRUM.orchid : SPECTRUM.violet}"/>
    </g>`;
  }

  if (isBeta || (stage === 'ga' && tier === 'studio')) {
    const yBase = H - 14;
    let scaleTicks = '';
    for (let x = 220; x <= 780; x += 14) {
      const dist = Math.abs(x - 500) / 280;
      const major = (x - 220) % 70 === 0;
      const h = major ? 6.5 : 3.5;
      const a = (1 - dist * 0.72) * (isBeta ? (dark ? 0.34 : 0.25) : (dark ? 0.22 : 0.16));
      const c = x < 420 ? inkL : x < 580 ? SPECTRUM.orchid : inkR;
      scaleTicks += `<line x1="${x}" y1="${yBase}" x2="${x}" y2="${fmt(yBase - h)}" stroke="${c}" stroke-opacity="${fmt(a)}" stroke-width="${major ? 1.1 : 0.8}" stroke-linecap="round"/>`;
    }
    out += `<g>${scaleTicks}</g>`;
  }

  return out;
}

function renderStageBadge(url, { stage, dark }) {
  if (stage === 'ga') return '';
  const isAlpha = stage === 'alpha';
  const label = isAlpha ? '0.4 · ALPHA' : '0.4 · BETA';
  const w = isAlpha ? 126 : 116;
  const h = 26;
  const x = 1000 - 56 - w;
  const y = 20;
  const bg = dark
    ? isAlpha
      ? shade(SPECTRUM.indigo, 0.56)
      : shade(mixHex(SPECTRUM.indigo, SPECTRUM.orchid, 0.4), 0.54)
    : isAlpha
    ? tint(SPECTRUM.violet, 0.90)
    : tint(SPECTRUM.orchid, 0.90);
  const stroke = isAlpha ? (dark ? tint(SPECTRUM.violet, 0.38) : SPECTRUM.violet) : url('badgeBorder');
  const textFill = dark
    ? isAlpha
      ? tint(SPECTRUM.violet, 0.68)
      : tint(SPECTRUM.gold, 0.45)
    : isAlpha
    ? SPECTRUM.indigo
    : shade(SPECTRUM.indigo, 0.12);
  const dotFill = isAlpha ? SPECTRUM.gold : SPECTRUM.peach;

  return `<g>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="13" fill="${bg}" fill-opacity="${dark ? 0.88 : 0.94}" stroke="${stroke}" stroke-width="1.15"${isAlpha ? ' stroke-dasharray="4 3"' : ''} stroke-opacity="${dark ? 0.72 : 0.58}"/>
    <circle cx="${x + 15}" cy="${y + h / 2}" r="3.1" fill="${dotFill}"/>
    <text x="${x + 25}" y="${y + 17}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, Liberation Mono, DejaVu Sans Mono, monospace" font-size="11.2" font-weight="bold" letter-spacing="1.1" fill="${textFill}">${label}</text>
  </g>`;
}

function renderSpectrumBackdrop(url, { dark, H }) {
  const rand = makeRand(4048);
  let stars = '';
  for (let i = 0; i < 58; i++) {
    const x = 22 + rand() * 956;
    const y = 14 + rand() * 140;
    if (x > 140 && x < 860 && y > 32 && y < 176) continue;
    const isStar = rand() > 0.72;
    const color = SPECTRUM_LIST[Math.floor(rand() * SPECTRUM_LIST.length)];
    const c = dark ? tint(color, 0.48) : shade(color, 0.08);
    const op = dark ? 0.24 + rand() * 0.52 : 0.18 + rand() * 0.34;
    if (isStar) {
      const r = 2.6 + rand() * 2.8;
      stars += `<path d="${star4Path(x, y, r, r * 0.28)}" fill="${c}" opacity="${fmt(op)}"/>`;
    } else {
      const r = 0.9 + rand() * 1.3;
      stars += `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" fill="${c}" opacity="${fmt(op)}"/>`;
    }
  }

  const waves = [
    {
      d: `M0 ${H} L0 168 C130 144 240 192 390 176 C540 160 660 194 810 164 C900 146 955 154 1000 162 L1000 ${H} Z`,
      op: dark ? 0.14 : 0.12,
    },
    {
      d: `M0 ${H} L0 184 C160 164 290 202 455 186 C620 170 735 198 875 178 C935 170 970 174 1000 178 L1000 ${H} Z`,
      op: dark ? 0.22 : 0.18,
    },
    {
      d: `M0 ${H} L0 198 C190 184 340 208 515 196 C690 184 825 204 1000 190 L1000 ${H} Z`,
      op: dark ? 0.34 : 0.26,
    },
  ];
  const ridge = `M0 184 C160 164 290 202 455 186 C620 170 735 198 875 178 C935 170 970 174 1000 178`;

  return `<g>
    ${stars}
    ${waves.map((w) => `<path d="${w.d}" fill="${url('spec')}" opacity="${w.op}"/>`).join('')}
    <path d="${ridge}" fill="none" stroke="${url('spec')}" stroke-width="1.2" stroke-opacity="${dark ? 0.56 : 0.42}"/>
  </g>`;
}

export function buildBanner({ stage, tier, dark }) {
  const air = tier === 'air';
  const spectrum = tier === 'spectrum';
  const isAlpha = stage === 'alpha';
  const isBeta = stage === 'beta';

  const H = air ? 172 : 216;
  const id = `ir04_${stage[0]}${tier[0]}${dark ? 'd' : 'l'}_`;
  const url = (k) => `url(#${id}${k})`;

  const bgStops = spectrum
    ? dark
      ? [
          ['0%', shade(SPECTRUM.indigo, 0.72)],
          ['52%', shade(mixHex(SPECTRUM.indigo, SPECTRUM.orchid, 0.42), 0.66)],
          ['100%', shade(mixHex(SPECTRUM.indigo, SPECTRUM.orchid, 0.72), 0.64)],
        ]
      : [
          ['0%', tint(SPECTRUM.violet, 0.90)],
          ['52%', tint(SPECTRUM.orchid, 0.92)],
          ['100%', tint(SPECTRUM.gold, 0.87)],
        ]
    : isAlpha
    ? dark
      ? [
          ['0%', shade(SPECTRUM.indigo, 0.74)],
          ['55%', shade(mixHex(SPECTRUM.indigo, SPECTRUM.violet, 0.35), 0.72)],
          ['100%', shade(SPECTRUM.indigo, 0.68)],
        ]
      : [
          ['0%', tint(SPECTRUM.violet, 0.93)],
          ['60%', tint(SPECTRUM.violet, 0.96)],
          ['100%', tint(SPECTRUM.gold, 0.95)],
        ]
    : isBeta
    ? dark
      ? [
          ['0%', shade(SPECTRUM.indigo, 0.74)],
          ['54%', shade(mixHex(SPECTRUM.indigo, SPECTRUM.orchid, 0.30), 0.72)],
          ['100%', shade(mixHex(SPECTRUM.indigo, SPECTRUM.orchid, 0.52), 0.70)],
        ]
      : [
          ['0%', tint(SPECTRUM.violet, 0.93)],
          ['52%', tint(SPECTRUM.orchid, 0.94)],
          ['100%', tint(SPECTRUM.peach, 0.92)],
        ]
    : dark
    ? [
        ['0%', shade(SPECTRUM.indigo, 0.74)],
        ['52%', shade(mixHex(SPECTRUM.indigo, SPECTRUM.orchid, 0.36), 0.71)],
        ['100%', shade(mixHex(SPECTRUM.indigo, SPECTRUM.orchid, 0.62), 0.69)],
      ]
    : [
        ['0%', tint(SPECTRUM.violet, 0.93)],
        ['50%', tint(SPECTRUM.orchid, 0.94)],
        ['100%', tint(SPECTRUM.gold, 0.91)],
      ];

  const specStops = SPECTRUM_LIST.map((c, i) => [`${fmt((i / 5) * 100)}%`, c]);
  const face = 12.2;
  const extrude = isAlpha ? 2.4 : isBeta ? 2.7 : 3.0;
  const rightShade = shade(SPECTRUM.indigo, 0.72);
  const bottomShade = shade(SPECTRUM.indigo, 0.86);

  const defs = `<defs>
    <g id="${id}cube">
      <path d="M0 0 H${face} V${face} H0 Z" fill="currentColor"/>
      <path d="M0 0 H${face} V1.6 H0 Z" fill="#ffffff" opacity="${dark ? 0.36 : 0.32}"/>
      <path d="M0 1.6 H1.5 V${face} H0 Z" fill="#ffffff" opacity="${dark ? 0.24 : 0.22}"/>
      <path d="M${face} 0 L${fmt(face + extrude)} ${fmt(extrude)} V${fmt(face + extrude)} L${face} ${face} Z" fill="currentColor"/>
      <path d="M${face} 0 L${fmt(face + extrude)} ${fmt(extrude)} V${fmt(face + extrude)} L${face} ${face} Z" fill="${rightShade}" opacity="${dark ? 0.50 : 0.38}"/>
      <path d="M0 ${face} H${face} L${fmt(face + extrude)} ${fmt(face + extrude)} H${fmt(extrude)} Z" fill="currentColor"/>
      <path d="M0 ${face} H${face} L${fmt(face + extrude)} ${fmt(face + extrude)} H${fmt(extrude)} Z" fill="${bottomShade}" opacity="${dark ? 0.66 : 0.52}"/>
    </g>
    <linearGradient id="${id}bg" x1="0" y1="0" x2="${spectrum ? '0.6' : '1'}" y2="${spectrum ? '1' : '0.15'}">${stopList(bgStops)}</linearGradient>
    <linearGradient id="${id}spec" x1="0" y1="0" x2="1" y2="0">${stopList(specStops)}</linearGradient>
    <linearGradient id="${id}badgeBorder" x1="0" y1="0" x2="1" y2="0">${stopList([['0%', SPECTRUM.violet], ['55%', SPECTRUM.orchid], ['100%', SPECTRUM.peach]])}</linearGradient>
    ${air ? '' : `<clipPath id="${id}clip">${rect(0, 0, 1000, H, '#ffffff', 1, 20)}</clipPath>`}
    <radialGradient id="${id}glowL" cx="50%" cy="50%" r="50%">${stopList([['0%', SPECTRUM.violet, 1], ['100%', SPECTRUM.violet, 0]])}</radialGradient>
    <radialGradient id="${id}glowC" cx="50%" cy="50%" r="50%">${stopList([['0%', SPECTRUM.orchid, 1], ['100%', SPECTRUM.orchid, 0]])}</radialGradient>
    <radialGradient id="${id}glowR" cx="50%" cy="50%" r="50%">${stopList([['0%', SPECTRUM.coral, 0.95], ['46%', SPECTRUM.orchid, 0.52], ['100%', SPECTRUM.orchid, 0]])}</radialGradient>
    <radialGradient id="${id}glowGold" cx="50%" cy="50%" r="50%">${stopList([['0%', SPECTRUM.gold, 0.90], ['50%', SPECTRUM.peach, 0.36], ['100%', SPECTRUM.peach, 0]])}</radialGradient>
    <radialGradient id="${id}halo" cx="50%" cy="46%" r="50%">${stopList([
      ['0%', dark ? tint(SPECTRUM.violet, 0.22) : SPECTRUM.violet, dark ? 0.24 : 0.12],
      ['56%', SPECTRUM.orchid, dark ? 0.09 : 0.05],
      ['100%', SPECTRUM.indigo, 0],
    ])}</radialGradient>
    <radialGradient id="${id}prismGlow" cx="50%" cy="50%" r="50%">${stopList([
      ['0%', SPECTRUM.gold, dark ? 0.34 : 0.26],
      ['55%', SPECTRUM.orchid, dark ? 0.14 : 0.10],
      ['100%', SPECTRUM.violet, 0],
    ])}</radialGradient>
    <linearGradient id="${id}ringL" x1="-68" y1="-44" x2="-24" y2="54" gradientUnits="userSpaceOnUse">${stopList([
      ['0%', dark ? tint(SPECTRUM.violet, 0.38) : SPECTRUM.violet, 0.22],
      ['50%', dark ? tint(SPECTRUM.violet, 0.26) : SPECTRUM.violet, dark ? 0.82 : 0.68],
      ['100%', SPECTRUM.orchid, 0.26],
    ])}</linearGradient>
    <linearGradient id="${id}ringR" x1="68" y1="-44" x2="24" y2="54" gradientUnits="userSpaceOnUse">${stopList([
      ['0%', SPECTRUM.orchid, 0.24],
      ['50%', SPECTRUM.peach, dark ? 0.85 : 0.72],
      ['100%', SPECTRUM.gold, 0.34],
    ])}</linearGradient>
    <linearGradient id="${id}ringFull" x1="-68" y1="0" x2="68" y2="0" gradientUnits="userSpaceOnUse">${stopList([
      ['0%', dark ? tint(SPECTRUM.violet, 0.34) : SPECTRUM.violet],
      ['48%', SPECTRUM.orchid],
      ['78%', SPECTRUM.peach],
      ['100%', SPECTRUM.gold],
    ])}</linearGradient>
    <linearGradient id="${id}spark" x1="300" y1="74" x2="322" y2="96" gradientUnits="userSpaceOnUse">${stopList([['0%', SPECTRUM.orchid], ['50%', SPECTRUM.coral], ['100%', SPECTRUM.gold]])}</linearGradient>
    ${
      isAlpha
        ? `<pattern id="${id}grid" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="8" cy="8" r="0.95" fill="${dark ? tint(SPECTRUM.violet, 0.5) : SPECTRUM.indigo}" opacity="${dark ? 0.18 : 0.13}"/></pattern>`
        : ''
    }
  </defs>`;

  let art = '';
  if (!air) {
    art += rect(0, 0, 1000, H, url('bg'));
    const gL = isAlpha ? (dark ? 0.25 : 0.12) : dark ? 0.28 : 0.13;
    const gC = isAlpha ? (dark ? 0.08 : 0.04) : dark ? 0.20 : 0.08;
    const gR = isAlpha ? (dark ? 0.09 : 0.05) : spectrum ? (dark ? 0.26 : 0.14) : dark ? 0.18 : 0.10;
    const gGold = isAlpha ? (dark ? 0.05 : 0.04) : spectrum ? (dark ? 0.18 : 0.14) : dark ? 0.12 : 0.10;
    art += `<ellipse cx="150" cy="112" rx="340" ry="175" fill="${url('glowL')}" opacity="${gL}"/>`;
    art += `<ellipse cx="515" cy="108" rx="270" ry="135" fill="${url('glowC')}" opacity="${gC}"/>`;
    art += `<ellipse cx="865" cy="86" rx="280" ry="155" fill="${url('glowR')}" opacity="${gR}"/>`;
    art += `<ellipse cx="920" cy="154" rx="210" ry="118" fill="${url('glowGold')}" opacity="${gGold}"/>`;
  }

  if (isAlpha && !air) {
    art += `<path d="M0 0 H1000 V${H} H0 Z M130 34 V${H - 34} H870 V34 Z" fill="${url('grid')}" fill-rule="evenodd"/>`;
    art += `<line x1="60" y1="108" x2="940" y2="108" stroke="${dark ? tint(SPECTRUM.violet, 0.45) : SPECTRUM.indigo}" stroke-opacity="${dark ? 0.11 : 0.08}" stroke-width="0.75" stroke-dasharray="3 6"/>`;
  }

  if (spectrum && !air) {
    art += renderSpectrumBackdrop(url, { dark, H });
  }

  if (!air) {
    art += renderViewfinder({ stage, tier, dark, H });
  }

  const lockup = `
    <g transform="translate(220, 108)">
      ${renderApertureRing(url, { stage, dark, air })}
      <g transform="scale(0.98)">
        ${renderTriangulatedIris({ stage, dark })}
      </g>
    </g>
    ${renderPrismBridge(url, { stage, dark, xStart: 304, xEnd: 496, cy: 108 })}
    <g transform="translate(526, 59)">
      ${renderBeveledPixelIris(url, { id, stage, dark })}
    </g>
  `;

  if (air) {
    art += `<g transform="translate(500, 86) scale(0.86) translate(-500, -108)">${lockup}</g>`;
  } else {
    art += lockup;
  }

  if (!air) {
    art += renderStageBadge(url, { stage, dark });
  }

  const border = air
    ? ''
    : `<rect x="0.5" y="0.5" width="999" height="${H - 1}" rx="19.5" fill="none" stroke="${url('spec')}" stroke-opacity="${dark ? (spectrum ? 0.34 : 0.26) : (spectrum ? 0.24 : 0.18)}" stroke-width="1"/>`;

  const body = air ? `${defs}${art}` : `${defs}<g clip-path="${url('clip')}">${art}</g>${border}`;
  return { H, body };
}

function wrapSvg(w, h, body, title, desc) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeXml(title)}">
  <title>${escapeXml(title)}</title>
  <desc>${escapeXml(desc)}</desc>
  ${body}
</svg>\n`;
}

const TARGETS = {
  alpha: [
    { base: 'iris-0.4-alpha-banner', stage: 'alpha', tier: 'studio', title: 'Iris 0.4.0-alpha Banner', desc: 'Iris 0.4.0-alpha Optical Blueprint banner with ruler-and-compass triangulated iris, 6-channel prism bridge, and 3D beveled pixel-block IRIS wordmark.' },
  ],
  beta: [
    { base: 'iris-0.4-beta-banner', stage: 'beta', tier: 'studio', title: 'Iris 0.4.0-beta Banner', desc: 'Iris 0.4.0-beta Darkroom Focus banner with faceted crystal iris, 6-channel prism bridge, and 3D beveled pixel-block IRIS wordmark.' },
  ],
  ga: [
    { base: 'iris-0.4-air', stage: 'ga', tier: 'air', title: 'Iris 0.4 Air Banner', desc: 'Iris 0.4 transparent Air banner with 38-triangle crystal iris, 6-channel prism bridge, and 3D beveled pixel-block IRIS wordmark.' },
    { base: 'iris-0.4-banner', stage: 'ga', tier: 'studio', title: 'Iris 0.4 Studio Banner', desc: 'Iris 0.4 evergreen Studio homepage banner with 38-triangle crystal iris, 6-channel prism bridge, and 3D beveled pixel-block IRIS wordmark.' },
    { base: 'iris-0.4-spectrum', stage: 'ga', tier: 'spectrum', title: 'Iris 0.4 Spectrum Banner', desc: 'Iris 0.4 Spectrum release showcase banner with layered 6-color waves, starlight motes, 38-triangle crystal iris, and 3D beveled pixel-block IRIS wordmark.' },
  ],
};

function parseCliArgs(argv) {
  let stages = ['alpha'];
  let outDir = DEFAULT_OUT;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--all') {
      stages = ['alpha', 'beta', 'ga'];
    } else if (arg === '--stage' && argv[i + 1]) {
      const val = argv[++i];
      if (!Object.hasOwn(TARGETS, val)) throw new Error(`未知 --stage：${val}（支持 alpha、beta、ga）`);
      stages = [val];
    } else if (arg === '--out' && argv[i + 1]) {
      outDir = path.resolve(argv[++i]);
    }
  }
  return { stages, outDir };
}

export function generateBrandAssets({ stages = ['alpha'], outDir = DEFAULT_OUT } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const stageKey of stages) {
    for (const item of TARGETS[stageKey]) {
      for (const dark of [false, true]) {
        const filename = dark ? `${item.base}-dark.svg` : `${item.base}.svg`;
        const { H, body } = buildBanner({ stage: item.stage, tier: item.tier, dark });
        const svg = wrapSvg(
          1000,
          H,
          body,
          `${item.title}${dark ? ' (Dark)' : ' (Light)'}`,
          `${item.desc} ${dark ? 'Dark mode.' : 'Light mode.'}`
        );
        const dest = path.join(outDir, filename);
        fs.writeFileSync(dest, svg);
        written.push({ filename, width: 1000, height: H, bytes: Buffer.byteLength(svg) });
      }
    }
  }
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseCliArgs(process.argv.slice(2));
  const written = generateBrandAssets(opts);
  for (const w of written) {
    console.log('wrote', w.filename, `${w.width}x${w.height}`, `${w.bytes} bytes`);
  }
}
