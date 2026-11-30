// The live API address for release builds. It must use https. The demo API is reached through the website's address.
const RELEASE_API_URL = 'https://allu-baba.vercel.app';

// In development the phone reaches the API on your computer after you run:
//   adb reverse tcp:4000 tcp:4000
export const API_URL = __DEV__ ? 'http://localhost:4000' : RELEASE_API_URL;
