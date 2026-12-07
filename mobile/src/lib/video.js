// Recognises YouTube and Instagram links so posts can show them as videos. Shared by the app and the website.

/** The video id of a YouTube link (watch, youtu.be, shorts, embed or live), or null. */
export function youtubeId(url) {
  if (!url) return null;
  const match = String(url).match(
    /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/i,
  );
  return match ? match[1] : null;
}

/** The picture YouTube shows for a video. */
export const youtubeThumb = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

/** Whether a link is an Instagram post or reel. */
export const isInstagram = url => /^https?:\/\/(www\.)?instagram\.com\/(p|reel|reels|tv)\//i.test(url ?? '');

/** A link that opens the same text in Google Translate, which is free, in the given language. */
export const translateUrl = (text, language) =>
  `https://translate.google.com/?sl=auto&tl=${language}&op=translate&text=${encodeURIComponent(text.slice(0, 4000))}`;
