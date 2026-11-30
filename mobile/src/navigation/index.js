import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  createNavigationContainerRef,
  DefaultTheme,
  NavigationContainer,
  useNavigation,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppHeader, AppTabBar } from '../components/bars';
import { reduceMotion } from '../components/motion';
import DialogHost from '../components/DialogHost';
import { IconButton, Loading, Problem, Row } from '../components/ui';
import { useApp } from '../context/AppContext';
import { useMemberOnly, usePaged } from '../hooks';
import { listenForPush } from '../lib/push';
import * as Account from '../screens/AccountScreens';
import { LoginScreen, OnboardingScreen } from '../screens/AuthScreens';
import * as Cinema from '../screens/CinemaScreens';
import * as Clubs from '../screens/ClubScreens';
import * as Fotd from '../screens/FanOfTheDayScreens';
import * as Feed from '../screens/FeedScreens';
import * as Jobs from '../screens/JobScreens';
import * as Profiles from '../screens/ProfileScreens';
import { colors } from '../theme';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();
export const navigationRef = createNavigationContainerRef();

const appHeader = props => <AppHeader {...props} />;
const appTabBar = props => <AppTabBar {...props} />;

// [name, component, title key]
const SCREENS = [
  ['Post', Feed.PostScreen, 'screen.post'],
  ['CreatePost', Feed.CreatePostScreen, 'screen.createPost'],
  ['Search', Feed.SearchScreen, 'screen.search'],
  ['Saved', Feed.SavedScreen, 'post.saved'],
  ['Report', Feed.ReportScreen, 'report.title'],
  ['Profile', Profiles.ProfileScreen, 'screen.profile'],
  ['EditProfile', Profiles.EditProfileScreen, 'profile.edit'],
  ['People', Profiles.PeopleScreen, 'screen.people'],
  ['FollowRequests', Profiles.FollowRequestsScreen, 'profile.requests'],
  ['Blocked', Profiles.BlockedScreen, 'people.blocked'],
  ['Club', Clubs.ClubScreen, 'screen.club'],
  ['CreateClub', Clubs.CreateClubScreen, 'club.create'],
  ['ClubMembers', Clubs.ClubMembersScreen, 'club.memberList'],
  ['HidePost', Clubs.HidePostScreen, 'club.hidePost'],
  ['HiddenPosts', Clubs.HiddenPostsScreen, 'club.hiddenPosts'],
  ['ClubAdminRequest', Clubs.ClubAdminRequestScreen, 'club.becomeAdmin'],
  ['Tickets', Cinema.TicketsScreen, 'discover.Tickets'],
  ['Movies', Cinema.MoviesScreen, 'discover.Movies'],
  ['Movie', Cinema.MovieScreen, 'screen.movie'],
  ['Celebrities', Cinema.CelebritiesScreen, 'discover.Celebrities'],
  ['Celebrity', Cinema.CelebrityScreen, 'screen.celebrity'],
  ['Ott', Cinema.OttScreen, 'discover.Ott'],
  ['OttRelease', Cinema.OttReleaseScreen, 'discover.Ott'],
  ['News', Cinema.NewsScreen, 'discover.News'],
  ['NewsItem', Cinema.NewsItemScreen, 'discover.News'],
  ['Watch', Cinema.WatchScreen, 'discover.Watch'],
  ['Jobs', Jobs.JobsScreen, 'discover.Jobs'],
  ['Job', Jobs.JobScreen, 'screen.job'],
  ['MyJobs', Jobs.MyJobsScreen, 'jobs.mine'],
  ['JobForm', Jobs.JobFormScreen, 'jobs.submit'],
  ['FanOfTheDay', Fotd.FanOfTheDayScreen, 'discover.FanOfTheDay'],
  ['BookSlot', Fotd.BookSlotScreen, 'fotd.book'],
  ['Bookings', Fotd.BookingsScreen, 'fotd.mine'],
  ['Payment', Account.PaymentScreen, 'screen.payment'],
  ['Payments', Account.PaymentsScreen, 'payments.title'],
  ['Membership', Account.MembershipScreen, 'membership.title'],
  ['Points', Account.PointsScreen, 'points.title'],
  ['PointsHistory', Account.PointsHistoryScreen, 'points.history'],
  ['Settings', Account.SettingsScreen, 'settings.title'],
  ['NotificationSettings', Account.NotificationSettingsScreen, 'notify.title'],
  ['Sessions', Account.SessionsScreen, 'settings.devices'],
  ['Decisions', Account.DecisionsScreen, 'decisions.title'],
  ['Appeal', Account.AppealScreen, 'decisions.appeal'],
  ['Grievance', Account.GrievanceScreen, 'grievance.title'],
  ['DeleteAccount', Account.DeleteAccountScreen, 'delete.title'],
];

const TABS = [
  ['Home', Feed.HomeScreen, 'house'],
  ['Clubs', Clubs.ClubsScreen, 'users-round'],
  ['Discover', Cinema.DiscoverScreen, 'compass'],
  ['Alerts', Account.NotificationsScreen, 'bell'],
  ['Me', Profiles.MeScreen, 'user'],
];

function HomeActions() {
  const { t } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  return (
    <Row style={styles.actions}>
      <IconButton
        icon="search"
        color={colors.cream}
        label={t('screen.search')}
        onPress={() => navigation.navigate('Search')}
      />
      <IconButton
        icon="plus"
        filled
        size={26}
        label={t('screen.createPost')}
        onPress={() => memberOnly(() => navigation.navigate('CreatePost'))}
      />
    </Row>
  );
}

const homeActions = () => <HomeActions />;

function Tabs() {
  const { t, ready } = useApp();
  // Shares its data with the Alerts tab, so this doesn't send extra requests.
  const alerts = usePaged(
    '/notifications',
    {},
    { enabled: ready, refetchInterval: 120000 },
  );
  const unread = (ready && alerts.data?.pages[0]?.unread) || 0;
  return (
    <Tab.Navigator
      tabBar={appTabBar}
      screenOptions={{
        header: appHeader,
        animation: reduceMotion() ? 'none' : 'shift',
      }}
    >
      {TABS.map(([name, component, icon]) => (
        <Tab.Screen
          key={name}
          name={name}
          component={component}
          options={{
            title: name === 'Home' ? 'ALLU BABA' : t(`tabs.${name}`),
            tabBarLabel: t(`tabs.${name}`),
            tabBarIconName: icon,
            ...(name === 'Home' && { headerRight: homeActions }),
            ...(name === 'Alerts' &&
              unread > 0 && { tabBarBadge: unread > 99 ? '99+' : unread }),
          }}
        />
      ))}
    </Tab.Navigator>
  );
}

// Screens for writing something rise from the bottom. Everything else slides in from the right.
const RISE = ['CreatePost', 'Report', 'HidePost', 'BookSlot'];

const theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.accent,
    background: colors.page,
  },
};

export default function Navigation() {
  const { t, status, user, retry } = useApp();
  const queryClient = useQueryClient();
  const onboarding = status === 'signed_in' && !user.onboarded_at;
  // Holds a tapped notification until the app is ready to open it.
  const pending = useRef(null);

  const openPending = () => {
    const target = pending.current;
    if (
      !target ||
      !navigationRef.isReady() ||
      !navigationRef.getRootState()?.routeNames.includes(target[0])
    )
      return;
    pending.current = null;
    navigationRef.navigate(...target);
  };

  useEffect(
    () =>
      listenForPush({
        onOpen: data => {
          pending.current = Account.notificationTarget(data);
          openPending();
        },
        onReceive: () =>
          queryClient.invalidateQueries({
            queryKey: ['list', '/notifications'],
          }),
      }),
    [queryClient],
  );

  // Screens stay open underneath others, so their data can go out of date, for example after paying.
  // Moving between screens refreshes anything on screen that is older than its stale time.
  const changed = () => {
    openPending();
    queryClient.refetchQueries({ type: 'active', stale: true });
  };

  if (status === 'loading') return <Loading />;
  if (status === 'error') {
    return (
      <View style={styles.error}>
        <Problem error={{ status: 0 }} onRetry={retry} />
      </View>
    );
  }

  return (
    <NavigationContainer
      ref={navigationRef}
      theme={theme}
      onReady={openPending}
      onStateChange={changed}
    >
      <DialogHost />
      <Stack.Navigator
        screenOptions={{
          header: appHeader,
          animation: reduceMotion() ? 'none' : 'slide_from_right',
        }}
      >
        {onboarding ? (
          <Stack.Screen
            name="Onboarding"
            component={OnboardingScreen}
            options={{ title: 'ALLU BABA' }}
          />
        ) : (
          <>
            <Stack.Screen
              name="Tabs"
              component={Tabs}
              options={{ headerShown: false }}
            />
            <Stack.Screen
              name="Login"
              component={LoginScreen}
              options={{ title: 'ALLU BABA', presentation: 'modal' }}
            />
            {SCREENS.map(([name, component, title]) => (
              <Stack.Screen
                key={name}
                name={name}
                component={component}
                options={{
                  title: t(title),
                  ...(RISE.includes(name) &&
                    !reduceMotion() && { animation: 'slide_from_bottom' }),
                }}
              />
            ))}
          </>
        )}
        <Stack.Screen
          name="Legal"
          component={Account.LegalScreen}
          options={({ route }) => ({
            title: t(
              route.params.slug === 'terms' ? 'legal.terms' : 'legal.privacy',
            ),
          })}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  actions: { gap: 4, paddingRight: 8 },
  error: { flex: 1, padding: 24, backgroundColor: colors.page },
});
