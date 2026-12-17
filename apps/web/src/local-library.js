/** Restores browser-granted file access without duplicating a persisted item. */
export function reconnectLocalFile(item, file, fileObjects, queue, urls = URL) {
  const restored = !fileObjects.has(item.id);
  if (!restored) return false;
  fileObjects.set(item.id, file);
  for (const track of queue) {
    if (track.libraryId !== item.id) continue;
    if (track.url) urls.revokeObjectURL(track.url);
    track.url = urls.createObjectURL(file);
    track.playable = true;
  }
  return restored;
}

export function releaseQueueUrls(tracks, urls = URL) {
  for (const track of tracks) {
    if (track.url) urls.revokeObjectURL(track.url);
    delete track.url;
    track.playable = false;
  }
}
