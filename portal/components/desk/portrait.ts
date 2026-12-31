// The public website always shows a 4:5 master portrait. Sending only the
// resized, re-encoded image also removes EXIF data before leaving the phone.
export async function preparePhoto(file: File) {
  if (!/^image\/(jpeg|webp|png)$/i.test(file.type) || file.size > 16 * 1024 * 1024) {
    throw new Error("Choose a JPG, PNG or WebP photo under 16 MB.");
  }
  const picture = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("This photo could not be opened. Try a different picture.");
  });
  try {
    const unit = Math.min(200, Math.floor(picture.width / 4), Math.floor(picture.height / 5));
    if (unit < 40) throw new Error("Choose a photo at least 160 by 200 pixels.");
    const canvas = document.createElement("canvas");
    const sx = Math.min(picture.width, picture.height * 0.8), sy = sx * 1.25;
    for (const scale of [1, 0.8, 0.6]) {
      const size = Math.max(40, Math.floor(unit * scale));
      canvas.width = size * 4; canvas.height = size * 5;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("This browser cannot resize photos. Try another browser.");
      ctx.fillStyle = "#fbf7f2";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(picture, (picture.width - sx) / 2, (picture.height - sy) * 0.3, sx, sy, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.74, 0.65]) {
        const data = canvas.toDataURL("image/jpeg", quality);
        if (data.startsWith("data:image/jpeg;base64,") && data.length <= 135000) return data.split(",")[1];
      }
    }
    throw new Error("This photo is too large to send. Try a smaller picture.");
  } finally {
    picture.close();
  }
}
