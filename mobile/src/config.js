// Set this to your live API address before making a release build. It must use https.
const RELEASE_API_URL = 'https://api.example.com';

// In development the phone reaches the API on your computer after you run:
//   adb reverse tcp:4000 tcp:4000
export const API_URL = __DEV__ ? 'http://localhost:4000' : RELEASE_API_URL;
