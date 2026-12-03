// A screen to open once the app is ready, such as the membership plans after someone picks a plan while signing up.
// Signing up rebuilds the screens, so the request waits here until navigation can act on it.
let next = null;

export const setNextScreen = (...target) => {
  next = target;
};

export function takeNextScreen() {
  const target = next;
  next = null;
  return target;
}
