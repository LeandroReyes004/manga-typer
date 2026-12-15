export interface GeneratedSamplePage {
  dataUrl: string;
  width: number;
  height: number;
}

function drawVerticalJapanese(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  centerX: number,
  centerY: number,
  fontSize: number,
  bold = false,
): void {
  ctx.save();
  ctx.fillStyle = '#111111';
  ctx.font = `${bold ? '700' : '500'} ${fontSize}px "Yu Gothic", "Meiryo", "Hiragino Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const colSpacing = fontSize * 1.32;
  const startX = centerX + ((lines.length - 1) * colSpacing) / 2;

  lines.forEach((col, colIdx) => {
    const x = startX - colIdx * colSpacing;
    const chars = Array.from(col);
    const charStep = fontSize * 1.06;
    const startY = centerY - ((chars.length - 1) * charStep) / 2;

    chars.forEach((ch, charIdx) => {
      const y = startY + charIdx * charStep;
      ctx.fillText(ch, x, y);
    });
  });

  ctx.restore();
}

function drawSpikyBubble(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  spikes = 26,
): void {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i += 1) {
    const angle = (i / (spikes * 2)) * Math.PI * 2;
    const isOuter = i % 2 === 0;
    const radiusScale = isOuter ? 1.06 : 0.84;
    const x = cx + Math.cos(angle) * rx * radiusScale;
    const y = cy + Math.sin(angle) * ry * radiusScale;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#111111';
  ctx.stroke();
  ctx.restore();
}

function drawCloudBubble(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): void {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 3;

  const bumps = 14;
  ctx.beginPath();
  for (let i = 0; i <= bumps; i += 1) {
    const a1 = (i / bumps) * Math.PI * 2;
    const a2 = ((i + 1) / bumps) * Math.PI * 2;
    const mid = (a1 + a2) / 2;
    const x1 = cx + Math.cos(a1) * rx * 0.92;
    const y1 = cy + Math.sin(a1) * ry * 0.92;
    const x2 = cx + Math.cos(a2) * rx * 0.92;
    const y2 = cy + Math.sin(a2) * ry * 0.92;
    const cpX = cx + Math.cos(mid) * rx * 1.08;
    const cpY = cy + Math.sin(mid) * ry * 1.08;
    if (i === 0) ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(cpX, cpY, x2, y2);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Thought trail dots
  ctx.beginPath();
  ctx.arc(cx + rx * 0.55, cy + ry * 1.05, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + rx * 0.72, cy + ry * 1.24, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawScreentone(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  step = 10,
  radius = 1.8,
  alpha = 0.16,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = `rgba(17, 17, 17, ${alpha})`;
  for (let py = y; py < y + h; py += step) {
    const offset = ((py - y) / step) % 2 === 0 ? 0 : step / 2;
    for (let px = x + offset; px < x + w; px += step) {
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * Generates a high-contrast B&W sample manga page with Japanese speech bubbles
 * matching the built-in DemoOcrProvider so users can test OCR -> Inpaint -> Typeset immediately.
 */
export function generateSampleMangaPage(width = 960, height = 1360): GeneratedSamplePage {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Paper background
  ctx.fillStyle = '#f8f7f3';
  ctx.fillRect(0, 0, width, height);

  const margin = 38;
  const gutter = 20;
  const innerW = width - margin * 2;

  // --- PANEL 1 (Top wide dramatic panel) ---
  const p1 = { x: margin, y: margin, w: innerW, h: 420 };
  ctx.save();
  ctx.fillStyle = '#e7e5e0';
  ctx.fillRect(p1.x, p1.y, p1.w, p1.h);
  drawScreentone(ctx, p1.x, p1.y, p1.w, p1.h, 9, 1.7, 0.18);

  // Moon & rooftop silhouette
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(p1.x + p1.w * 0.45, p1.y + 135, 86, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#18181b';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Silhouette figure
  ctx.fillStyle = '#18181b';
  ctx.beginPath();
  ctx.moveTo(p1.x + p1.w * 0.34, p1.y + p1.h);
  ctx.lineTo(p1.x + p1.w * 0.42, p1.y + 210);
  ctx.lineTo(p1.x + p1.w * 0.47, p1.y + 185);
  ctx.lineTo(p1.x + p1.w * 0.51, p1.y + 215);
  ctx.lineTo(p1.x + p1.w * 0.58, p1.y + p1.h);
  ctx.closePath();
  ctx.fill();

  // Katana diagonal highlight
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(p1.x + p1.w * 0.36, p1.y + 280);
  ctx.lineTo(p1.x + p1.w * 0.62, p1.y + 170);
  ctx.stroke();

  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 5;
  ctx.strokeRect(p1.x, p1.y, p1.w, p1.h);
  ctx.restore();

  // --- PANEL 2 (Middle action slash with radial speedlines) ---
  const p2 = { x: margin, y: p1.y + p1.h + gutter, w: innerW, h: 420 };
  ctx.save();
  ctx.beginPath();
  ctx.rect(p2.x, p2.y, p2.w, p2.h);
  ctx.clip();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(p2.x, p2.y, p2.w, p2.h);

  // Action speedlines radiating from center-left
  const focusX = p2.x + p2.w * 0.46;
  const focusY = p2.y + p2.h * 0.52;
  ctx.strokeStyle = '#111111';
  for (let i = 0; i < 84; i += 1) {
    const angle = (i / 84) * Math.PI * 2;
    const innerR = 110 + (i % 4) * 28;
    const outerR = 720;
    ctx.lineWidth = i % 3 === 0 ? 3.2 : 1.4;
    ctx.beginPath();
    ctx.moveTo(focusX + Math.cos(angle) * innerR, focusY + Math.sin(angle) * innerR);
    ctx.lineTo(focusX + Math.cos(angle) * outerR, focusY + Math.sin(angle) * outerR);
    ctx.stroke();
  }

  // Dramatic slash arc
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.moveTo(p2.x - 20, p2.y + 340);
  ctx.quadraticCurveTo(p2.x + p2.w * 0.45, p2.y + 120, p2.x + p2.w + 20, p2.y + 180);
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 5;
  ctx.strokeRect(p2.x, p2.y, p2.w, p2.h);

  // --- PANEL 3 (Bottom split panels) ---
  const p3Y = p2.y + p2.h + gutter;
  const p3H = height - p3Y - margin;
  const leftW = Math.round(innerW * 0.56);
  const rightW = innerW - leftW - gutter;

  // Left bottom panel
  ctx.save();
  ctx.fillStyle = '#dedcd6';
  ctx.fillRect(margin, p3Y, leftW, p3H);
  drawScreentone(ctx, margin, p3Y, leftW, p3H, 7, 1.8, 0.25);
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 5;
  ctx.strokeRect(margin, p3Y, leftW, p3H);
  ctx.restore();

  // Right bottom close-up eye panel
  const rightX = margin + leftW + gutter;
  ctx.save();
  ctx.fillStyle = '#18181b';
  ctx.fillRect(rightX, p3Y, rightW, p3H);
  // Stylized intense manga eye
  const eyeCx = rightX + rightW * 0.5;
  const eyeCy = p3Y + p3H * 0.52;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(eyeCx - 110, eyeCy + 8);
  ctx.quadraticCurveTo(eyeCx, eyeCy - 64, eyeCx + 110, eyeCy - 4);
  ctx.quadraticCurveTo(eyeCx, eyeCy + 54, eyeCx - 110, eyeCy + 8);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#111111';
  ctx.beginPath();
  ctx.arc(eyeCx, eyeCy, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(eyeCx - 9, eyeCy - 9, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 5;
  ctx.strokeRect(rightX, p3Y, rightW, p3H);
  ctx.restore();

  // --- SPEECH BUBBLES WITH RAW JAPANESE TEXT ---
  // 1. Top-right oval dialogue bubble
  const b1 = { x: width * 0.56, y: height * 0.055, w: width * 0.34, h: height * 0.19 };
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.ellipse(b1.x + b1.w / 2, b1.y + b1.h / 2, b1.w / 2, b1.h / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  drawVerticalJapanese(
    ctx,
    ['待っていたぞ', '黒鉄…', 'この瞬間をな！'],
    b1.x + b1.w / 2,
    b1.y + b1.h / 2,
    22,
    true,
  );

  // 2. Top-left thought cloud
  const b2 = { x: width * 0.08, y: height * 0.085, w: width * 0.28, h: height * 0.15 };
  drawCloudBubble(ctx, b2.x + b2.w / 2, b2.y + b2.h / 2, b2.w / 2, b2.h / 2);
  drawVerticalJapanese(
    ctx,
    ['まずい…', '気配が完全に', '消えている'],
    b2.x + b2.w / 2,
    b2.y + b2.h / 2,
    18,
  );

  // 3. Mid-right spiky shout bubble
  const b3 = { x: width * 0.54, y: height * 0.39, w: width * 0.38, h: height * 0.20 };
  drawSpikyBubble(ctx, b3.x + b3.w / 2, b3.y + b3.h / 2, b3.w / 2, b3.h / 2, 24);
  drawVerticalJapanese(
    ctx,
    ['斬鉄・', '蒼焔閃っ！！'],
    b3.x + b3.w / 2,
    b3.y + b3.h / 2,
    27,
    true,
  );

  // 4. Mid-left narration box
  const b4 = { x: width * 0.07, y: height * 0.42, w: width * 0.30, h: height * 0.12 };
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 3.5;
  ctx.fillRect(b4.x, b4.y, b4.w, b4.h);
  ctx.strokeRect(b4.x, b4.y, b4.w, b4.h);
  ctx.restore();
  drawVerticalJapanese(
    ctx,
    ['その一撃は、', '夜の静寂を', '真っ二つに裂いた'],
    b4.x + b4.w / 2,
    b4.y + b4.h / 2,
    15,
  );

  // 5. Bottom-left whisper bubble
  const b5 = { x: width * 0.14, y: height * 0.70, w: width * 0.30, h: height * 0.17 };
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.ellipse(b5.x + b5.w / 2, b5.y + b5.h / 2, b5.w / 2, b5.h / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  drawVerticalJapanese(
    ctx,
    ['…まだ、', '終わっていない'],
    b5.x + b5.w / 2,
    b5.y + b5.h / 2,
    19,
  );

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height,
  };
}
