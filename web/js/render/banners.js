import { css, shade } from "../color.js";

const populationFormat = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const SERIF = '"Palatino Linotype", Palatino, Georgia, serif';
const SANS = "-apple-system, system-ui, sans-serif";
export const BANNER_HEIGHT = 22;

export function layoutBanners(cities, camera, measureWidth, budget, reserved = [], frame = {left:0,top:0,right:camera.w,bottom:camera.h}) {
  const placed = [];
  for (const city of cities) {
    if (placed.length >= budget) break;
    const [ax, ay] = camera.toScreen(city.x, city.y);
    if (ax < frame.left-20 || ax > frame.right+20 || ay < frame.top+10 || ay > frame.bottom-10) continue;
    const width = measureWidth(city), height = BANNER_HEIGHT;
    const options = [
      [ax - width / 2, ay - 34], [ax + 10, ay - 29], [ax - width - 10, ay - 29],
      [ax - width / 2, ay + 15], [ax + 10, ay + 12], [ax - width - 10, ay + 12],
    ];
    for (const [x0,y0,x1,y1] of reserved) {
      if(ax<x0-48 || ax>x1+48 || ay<y0-48 || ay>y1+48) continue;
      options.push([ax-width/2,y0-height-10],[ax-width/2,y1+10],[x1+10,ay-height/2],[x0-width-10,ay-height/2]);
    }
    for (const [x, y] of options) {
      if (x < frame.left+7 || x + width > frame.right-7 || y < frame.top+7 || y + height > frame.bottom-7) continue;
      if (reserved.some(b=>x<b[2]+6 && x+width+6>b[0] && y<b[3]+6 && y+height+6>b[1])) continue;
      if (placed.some((b) => x < b.x + b.width + 6 && x + width + 6 > b.x && y < b.y + b.height + 6 && y + height + 6 > b.y)) continue;
      placed.push({ x, y, width, height, city, anchor: [ax, ay] });
      break;
    }
  }
  return placed;
}

export function bannerWidth(ctx, city) {
  ctx.font = `600 11px ${SERIF}`;
  const name = ctx.measureText(city.name).width;
  ctx.font = `700 9.5px ${SANS}`;
  const population = Number.isFinite(city.population) ? populationFormat.format(city.population) : "";
  return Math.ceil(name + ctx.measureText(population).width + (city.capital ? 39 : 29));
}

// Bronze frame colors and bevel treatment adapted from usaciv render/banners.js.
export function drawBanner(ctx, banner, color, selected = false) {
  const { x, y, width, height, city, anchor } = banner;
  const metal = selected ? ["#fff4c4", "#e6bd55", "#8d6418"] : ["#ecd08a", "#a8833f", "#4f3a1b"];
  const gradient = (top, bottom, colors) => {
    const fill = ctx.createLinearGradient(0, top, 0, bottom);
    colors.forEach((value, i) => fill.addColorStop(i / (colors.length - 1), value));
    return fill;
  };
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(anchor[0], anchor[1]);
  ctx.lineTo(Math.max(x + 6, Math.min(x + width - 6, anchor[0])), anchor[1] < y ? y : y + height);
  ctx.strokeStyle = "rgba(17,25,24,.8)"; ctx.stroke();
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
  ctx.beginPath(); ctx.roundRect(x, y, width, height, 4);
  ctx.fillStyle = gradient(y, y + height, metal); ctx.fill();
  ctx.strokeStyle = "rgba(7,13,17,.9)"; ctx.stroke();
  ctx.restore();
  ctx.beginPath(); ctx.roundRect(x + 1.5, y + 1.5, width - 3, height - 3, 2.5);
  ctx.fillStyle = gradient(y + 1, y + height - 1, ["#2b3849", "#18212d", "#0e141b"]); ctx.fill();
  const population = Number.isFinite(city.population) ? populationFormat.format(city.population) : "";
  ctx.font = `700 9.5px ${SANS}`;
  const capWidth = Math.max(13, ctx.measureText(population).width + 12);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x + 1.5, y + 1.5, width - 3, height - 3, 2.5); ctx.clip();
  ctx.beginPath(); ctx.moveTo(x + 1, y + 1); ctx.lineTo(x + capWidth - 4, y + 1); ctx.lineTo(x + capWidth + 1, y + height / 2); ctx.lineTo(x + capWidth - 4, y + height - 1); ctx.lineTo(x + 1, y + height - 1); ctx.closePath();
  ctx.fillStyle = gradient(y, y + height, [css(shade(color, 0.12)), css(shade(color, -0.18)), css(shade(color, -0.4))]); ctx.fill();
  ctx.restore();
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff0d3"; ctx.fillText(population, x + 6, y + height / 2 + 0.5);
  ctx.font = `600 11px ${SERIF}`;
  ctx.fillStyle = selected ? "#fff0b6" : "#eee0bd";
  ctx.fillText((city.capital ? "★ " : "") + city.name, x + capWidth + 6, y + height / 2 + 0.5);
}
