import React, { useSyncExternalStore } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { dialogs } from '../lib/alert';
import { colors } from '../theme';
import { PopIn, Pressy } from './motion';
import { Txt } from './ui';

/** Shows pop-ups from lib/alert.js. The website has its own version in module/user, so change both together. */
export default function DialogHost() {
  const dialog = useSyncExternalStore(dialogs.subscribe, dialogs.current);
  if (!dialog) return null;
  const press = button => {
    dialogs.close();
    button?.onPress?.();
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={() => press(null)}>
      <View style={s.backdrop}>
        <PopIn style={s.card}>
          <Txt kind="heading" accessibilityRole="header">
            {dialog.title}
          </Txt>
          {dialog.message ? <Txt>{dialog.message}</Txt> : null}
          <View style={s.buttons}>
            {dialog.buttons.map(button => (
              <Pressy
                key={button.text}
                accessibilityRole="button"
                style={s.button}
                onPress={() => press(button)}
              >
                <Txt
                  kind="label"
                  color={
                    button.style === 'destructive' ? colors.bad : colors.accent
                  }
                >
                  {button.text}
                </Txt>
              </Pressy>
            ))}
          </View>
        </PopIn>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(8, 4, 11, 0.78)',
  },
  card: {
    width: '100%',
    maxWidth: 400,
    padding: 20,
    gap: 10,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 4,
  },
  button: {
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
