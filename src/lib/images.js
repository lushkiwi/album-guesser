/**
 * Cover art URLs come from Deezer (…/1000x1000-000000-80-0-0.jpg) or the
 * iTunes CDN (…/600x600bb.jpg). Both encode the size in the path, so small
 * thumbnails can ask for a small file instead of scaling a 1000px JPEG.
 */
export function thumbUrl(url, size = 64) {
  if (!url) return url;
  if (/\/\d+x\d+-/.test(url)) return url.replace(/\/\d+x\d+-/, `/${size}x${size}-`);
  if (/\/\d+x\d+bb\.(jpg|png)/.test(url)) {
    return url.replace(/\/\d+x\d+bb\./, `/${size}x${size}bb.`);
  }
  return url;
}
