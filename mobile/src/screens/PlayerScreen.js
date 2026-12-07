import { useRoute } from '@react-navigation/native';
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';
import WebView from 'react-native-webview';
import { Button, Txt } from '../components/ui';
import { useApp } from '../context/AppContext';
import { openLink } from '../lib/links';
import { colors } from '../theme';

// Plays a YouTube video inside the app, as the client asked, using YouTube's own player.
// Some videos can only be played on YouTube, so there is always a button to open it there.

const page = id => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%}</style></head>
<body><iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0&modestbranding=1"
allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></body></html>`;

export function PlayerScreen() {
  const { t } = useApp();
  const { id, title } = useRoute().params;
  const { width } = useWindowDimensions();
  const [loading, setLoading] = useState(true);
  const link = `https://www.youtube.com/watch?v=${id}`;
  return (
    <View style={s.page}>
      <View style={[s.frame, { height: Math.round((width * 9) / 16) }]}>
        <WebView
          source={{ html: page(id), baseUrl: 'https://allu-baba.vercel.app' }}
          allowsFullscreenVideo
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          javaScriptEnabled
          onLoadEnd={() => setLoading(false)}
          // Links inside the player (such as the YouTube logo) open in YouTube, not in this screen.
          onShouldStartLoadWithRequest={req => {
            const inside = req.url.startsWith('https://www.youtube-nocookie.com/embed/') || req.url.startsWith('about:') || req.url === 'https://allu-baba.vercel.app/';
            if (!inside && req.isTopFrame) openLink(req.url, t('error.link'));
            return inside || !req.isTopFrame;
          }}
          style={s.web}
        />
        {loading && <ActivityIndicator color={colors.accent} style={s.spinner} />}
      </View>
      <View style={s.below}>
        {title ? (
          <Txt kind="label" color={colors.cream}>
            {title}
          </Txt>
        ) : null}
        <Button kind="secondary" icon="external-link" title={t('player.openYouTube')} onPress={() => openLink(link, t('error.link'))} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  frame: { backgroundColor: '#000' },
  web: { flex: 1, backgroundColor: '#000' },
  spinner: { position: 'absolute', top: '45%', alignSelf: 'center' },
  below: { padding: 16, gap: 12 },
});
