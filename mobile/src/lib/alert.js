// Used like React Native's Alert, but drawn by components/DialogHost.js instead of Android,
// so pop-ups look the same on every phone and on the website. The website also uses this file.
let queue = [];
const listeners = new Set();
const changed = next => {
  queue = next;
  listeners.forEach(listener => listener());
};

export const Alert = {
  /** buttons: [{ text, style: 'cancel' | 'destructive', onPress }] */
  alert(title, message, buttons = [{ text: 'OK' }]) {
    changed([...queue, { title, message, buttons }]);
  },
};

export const dialogs = {
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  current: () => queue[0] ?? null,
  close: () => changed(queue.slice(1)),
};
