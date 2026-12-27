import type { TagMeta } from '../../protocol.ts';

// The upper-left plane catches daylight. Darker cuts stay distinct in moonlight.
function relief(...planes: [string, string][]) {
  return '<svg class="relief" viewBox="0 0 32 32" aria-hidden="true">' +
    planes.map(([fill, d]) => `<path fill="${fill}" d="${d}"/>`).join('') + '</svg>';
}
const ink = 'var(--carving)', gold = '#efa946', light = '#ffe59e', shade = '#b76030';
const pine = '#367669', mint = '#79b89d', snow = '#fff5d4', red = '#cb5335';
export const art = {
  compass: relief([pine,'M2 16L6 6L16 2L26 6L30 16L26 26L16 30L6 26Z'],[mint,'M2 16L6 6L16 2L26 6L16 16Z'],
    [snow,'M7 25L13 13L19 19Z'],[gold,'M13 13L25 7L19 19Z'],[shade,'M16 16L25 7L19 19Z']),
  post: relief([shade,'M2 8L26 6L30 10V25L5 27L2 24Z'],[gold,'M2 8L28 8V23L3 24Z'],
    [light,'M3 23L15 14L28 23Z'],[shade,'M2 10L16 21L29 9Z'],[snow,'M2 8L16 18L28 8Z'],
    [red,'M12 15L16 13L20 15V19L16 21L12 19Z']),
  tower: relief([pine,'M0 23L9 17L24 18L32 24L19 31L7 29Z'],[mint,'M0 23L9 17L25 18L32 24L14 26Z'],
    [ink,'M9 23L12 9L20 9L23 23L16 25Z'],[snow,'M10 23L13 9H16V24Z'],[red,'M11 17L12 13H21L22 16Z'],
    [gold,'M11 8H21V12L16 14L11 12Z'],[light,'M11 8H16V14L11 12Z'],[pine,'M8 9L16 1L24 9L16 10Z'],[mint,'M8 9L16 1V10Z']),
  book: relief([shade,'M1 6L11 4L16 7L21 4L31 6V27L21 26L16 29L10 26L1 27Z'],[pine,'M1 4L10 3L16 6L21 3L31 4V24L21 23L16 26L11 23L1 24Z'],
    [snow,'M4 6L11 5L16 8V24L11 21L4 22Z'],[light,'M16 8L21 5L28 6V22L21 21L16 24Z'],
    [pine,'M17 8L23 5V16L20 14L17 17Z'],[shade,'M7 10H12V14H7ZM6 19L7 16H12L14 20Z']),
  sun: relief([gold,'M16 0L20 7L28 4L25 12L32 16L25 20L28 28L20 25L16 32L12 25L4 28L7 20L0 16L7 12L4 4L12 7Z'],
    [shade,'M8 17L16 9L24 16L20 24H12Z'],[light,'M8 16L12 9L19 8L24 16L19 21L12 21Z'],[snow,'M8 16L12 9L19 8L14 16Z']),
  moon: relief([ink,'M15 2L12 12L19 20L29 19L24 27L15 30L6 26L2 17L5 8Z'],[pine,'M5 8L12 12L19 20L15 26L5 22Z'],
    [mint,'M15 2L12 12L5 8Z'],[gold,'M24 1L26 6L31 8L26 10L24 15L22 10L17 8L22 6Z']),
  sound: relief([ink,'M2 11L9 10L17 3V29L9 22L2 21Z'],[mint,'M2 11L9 10V21L2 20Z'],
    [pine,'M9 10L17 3L16 19L9 21Z'],[gold,'M21 10L25 14V19L21 23V18L22 16L21 14ZM25 4L31 12V20L25 28V23L28 19V13L25 9Z']),
  mute: relief([ink,'M2 11L9 10L17 3V29L9 22L2 21Z'],[mint,'M2 11L9 10V21L2 20Z'],
    [pine,'M9 10L17 3L16 19L9 21Z'],[red,'M20 12L23 10L26 14L29 10L32 12L28 16L32 20L29 22L26 18L23 22L20 20L24 16Z']),
  calendar: relief([shade,'M3 6H29V27L26 30H4Z'],[snow,'M3 8H28V26L4 27Z'],[red,'M3 6H29L28 13H3Z'],
    [pine,'M8 2H11V10H8ZM20 2H23V10H20ZM8 16H13V20H8ZM17 16H22V20H17ZM8 22H13V24H8Z']),
  plane: relief([shade,'M2 8L31 16L7 26L11 17Z'],[gold,'M1 5L31 15L6 24L11 15Z'],
    [light,'M1 5L31 15L11 15Z'],[pine,'M11 15L31 15L13 19L11 24Z']),
  chat: relief([pine,'M3 4H26L30 9V23H15L7 30V23H3Z'],[mint,'M2 5H26V20H13L7 25V20H2Z'],
    [snow,'M7 9H21V12H7ZM7 14H17V17H7Z']),
  crystal: relief([pine,'M2 12L8 4H24L30 12L16 29Z'],[mint,'M2 12L8 4H24L16 13Z'],[light,'M9 12L16 5L23 12L16 27Z'],[gold,'M9 12H23L16 27Z']),
  hammer: relief([shade,'M4 25L21 6L26 10L8 29Z'],[gold,'M4 24L20 6L22 7L6 27Z'],
    [pine,'M12 3L18 2L29 13L23 20L15 11L11 13L8 8Z'],[mint,'M8 8L12 3L18 2L29 13L22 13L15 6Z']),
  pen: relief([pine,'M3 28L7 13L19 2L29 3L27 14L15 25Z'],[mint,'M3 28L7 13L19 2L29 3Z'],
    [snow,'M2 28L24 6L10 24L7 30Z'],[gold,'M14 27H29V30H10Z']),
  reel: relief([pine,'M2 5H23V26H2ZM23 12L31 7V25L23 20Z'],[mint,'M2 5H23L13 12H2Z'],[light,'M9 10L18 15L9 21Z']),
  leaf: relief([pine,'M4 20L7 9L28 3L24 22L13 27Z'],[mint,'M4 20L7 9L28 3Z'],[gold,'M2 27L23 9L6 30Z']),
  sail: relief([pine,'M1 21H31L24 28H8Z'],[mint,'M2 21H31L8 25Z'],[shade,'M14 2H17V21H14Z'],[gold,'M13 3V19H2Z'],[light,'M18 4V19H28Z']),
};

export function skillArt(meta: TagMeta) {
  const name = meta.id + ' ' + meta.label;
  if (/工程|开发|研发|engineering|code|build/i.test(name)) return art.hammer;
  if (/影音|音视频|媒体|media|video/i.test(name)) return art.reel;
  if (/知识|采编|文献|research|knowledge|librar/i.test(name)) return art.book;
  if (/内容|写作|content|writ/i.test(name)) return art.pen;
  if (/视觉|设计|创意|design|visual/i.test(name)) return art.crystal;
  if (/管理|总控|general|hub|lead/i.test(name)) return art.tower;
  if (/运维|基建|operations|ops/i.test(name)) return art.sail;
  return art.leaf;
}
