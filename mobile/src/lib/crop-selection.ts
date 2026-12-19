export type CropBox = { x: number; y: number; width: number; height: number };
export type Corner = 'tl' | 'tr' | 'bl' | 'br';
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
export function initialCrop(width: number, height: number, aspect: number): CropBox {
  const w = Math.min(width, height * aspect), h = w / aspect;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}
export function moveCrop(box: CropBox, dx: number, dy: number, width: number, height: number): CropBox {
  return { ...box, x: clamp(box.x + dx, 0, width - box.width), y: clamp(box.y + dy, 0, height - box.height) };
}
export function resizeCrop(box: CropBox, dx: number, dy: number, corner: Corner, width: number, height: number): CropBox {
  const left = corner.endsWith('l'), top = corner.startsWith('t');
  const anchorX = left ? box.x + box.width : box.x, anchorY = top ? box.y + box.height : box.y;
  const movingX = left ? box.x : box.x + box.width, movingY = top ? box.y : box.y + box.height;
  const directionX = left ? -1 : 1, directionY = top ? -1 : 1;
  const aspect = box.width / box.height;
  const candidateX = (movingX + dx - anchorX) * directionX;
  const candidateY = (movingY + dy - anchorY) * directionY;
  // Project the finger's 2D motion onto the crop's aspect-ratio diagonal.
  // This keeps the handle as close as possible to the finger instead of
  // amplifying one axis to match the other, which felt fast and jumpy.
  const projectedHeight = (candidateX * aspect + candidateY) / (aspect * aspect + 1);
  const maxWidth = Math.min(left ? anchorX : width - anchorX, (top ? anchorY : height - anchorY) * aspect);
  const w = clamp(projectedHeight * aspect, Math.min(48, maxWidth), maxWidth), h = w / aspect;
  return { x: left ? anchorX - w : anchorX, y: top ? anchorY - h : anchorY, width: w, height: h };
}
export function sourceCrop(box: CropBox, scale: number, width: number, height: number) {
  const originX = clamp(Math.round(box.x / scale), 0, width - 1), originY = clamp(Math.round(box.y / scale), 0, height - 1);
  return { originX, originY, width: clamp(Math.round(box.width / scale), 1, width - originX), height: clamp(Math.round(box.height / scale), 1, height - originY) };
}

/** Free crop corners track the finger in preview coordinates, one-to-one. */
export function resizeFreeCrop(box:CropBox,dx:number,dy:number,corner:Corner,width:number,height:number):CropBox {
 const left=corner.endsWith('l'),top=corner.startsWith('t');
 const x1=left?clamp(box.x+dx,0,box.x+box.width-Math.min(32,box.width)):box.x;
 const y1=top?clamp(box.y+dy,0,box.y+box.height-Math.min(32,box.height)):box.y;
 const x2=left?box.x+box.width:clamp(box.x+box.width+dx,x1+Math.min(32,box.width),width);
 const y2=top?box.y+box.height:clamp(box.y+box.height+dy,y1+Math.min(32,box.height),height);
 return{x:x1,y:y1,width:x2-x1,height:y2-y1};
}

/** Pinch around the centre of the current frame, preserving even a custom ratio. */
export function pinchCrop(box: CropBox, distanceRatio: number, width: number, height: number): CropBox {
  if (!(distanceRatio > 0) || !Number.isFinite(distanceRatio)) return box;
  const maxScale = Math.min(width / box.width, height / box.height);
  const minScale = Math.min(maxScale, Math.max(44 / box.width, 44 / box.height));
  const scale = clamp(1 / distanceRatio, minScale, maxScale);
  const w = box.width * scale, h = box.height * scale;
  return {
    width: w, height: h,
    x: clamp(box.x + (box.width - w) / 2, 0, width - w),
    y: clamp(box.y + (box.height - h) / 2, 0, height - h),
  };
}
