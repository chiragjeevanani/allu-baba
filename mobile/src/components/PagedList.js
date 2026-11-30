import React, { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../context/AppContext';
import { colors } from '../theme';
import { FadeIn } from './motion';
import { Button, Empty, Loading, Problem } from './ui';

const keyOf = item => item.id;
// The first screenful rises into place one after another. Items further down appear straight away, so scrolling stays smooth.
const ANIMATED_ITEMS = 10;
const Gap = () => <View style={s.gap} />;

/** A list for usePaged(). It loads more near the end and only keeps rows near the screen in memory. */
export default function PagedList({
  result,
  renderItem,
  header,
  empty,
  emptyAction,
  padded,
  gap = true,
  ...props
}) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  // Only a pull shows the spinner, not a refresh in the background.
  const [pulling, setPulling] = useState(false);
  const {
    items,
    isPending,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = result;

  const refresh = async () => {
    setPulling(true);
    await refetch();
    setPulling(false);
  };
  // empty={null} shows nothing, for lists whose first item is shown above them.
  let placeholder =
    empty === null ? null : <Empty text={empty}>{emptyAction}</Empty>;
  if (isPending) placeholder = <Loading />;
  else if (error && !result.data)
    placeholder = <Problem error={error} onRetry={refetch} />;

  let footer = null;
  if (isFetchingNextPage)
    footer = <ActivityIndicator color={colors.accent} style={s.footer} />;
  else if (isFetchNextPageError) {
    footer = (
      <Button
        kind="secondary"
        title={t('common.retry')}
        onPress={() => fetchNextPage()}
        style={s.footer}
      />
    );
  }

  return (
    <FlatList
      data={items}
      keyExtractor={keyOf}
      renderItem={info =>
        info.index < ANIMATED_ITEMS ? (
          <FadeIn
            index={info.index}
            style={props.numColumns ? s.cell : undefined}
          >
            {renderItem(info)}
          </FadeIn>
        ) : (
          renderItem(info)
        )
      }
      ListHeaderComponent={header}
      ListEmptyComponent={placeholder}
      ListFooterComponent={footer}
      ItemSeparatorComponent={gap ? Gap : undefined}
      onEndReached={() => {
        if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError)
          fetchNextPage();
      }}
      onEndReachedThreshold={0.6}
      initialNumToRender={6}
      maxToRenderPerBatch={6}
      windowSize={7}
      removeClippedSubviews
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={refresh}
          colors={[colors.accent]}
        />
      }
      style={s.list}
      contentContainerStyle={[
        s.content,
        padded && s.padded,
        { paddingBottom: insets.bottom + 24 },
      ]}
      {...props}
    />
  );
}

const s = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.page },
  content: { flexGrow: 1 },
  padded: { padding: 16 },
  gap: { height: 10 },
  footer: { margin: 20 },
  cell: { flexShrink: 1 },
});
