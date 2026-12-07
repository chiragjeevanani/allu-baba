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
import { api } from '../lib/api';
import { AppHeader, AppTabBar } from '../components/bars';
import { reduceMotion } from '../components/motion';
import DialogHost from '../components/DialogHost';
import { Icon, IconButton, Loading, Problem, Row } from '../components/ui';
import { useApp } from '../context/AppContext';
import { takeNextScreen } from '../lib/nextScreen';
import { listenForPush } from '../lib/push';
import * as Account from '../screens/AccountScreens';
import { LoginScreen } from '../screens/AuthScreens';
import { OnboardingScreen } from '../screens/ProfileForm';
import * as Cinema from '../screens/CinemaScreens';
import * as Clubs from '../screens/ClubScreens';
import * as Fotd from '../screens/FanOfTheDayScreens';
import * as Feed from '../screens/FeedScreens';
import * as Jobs from '../screens/JobScreens';
import * as Explore from '../screens/ExploreScreens';
import * as Me from '../screens/MyProfile';
import * as Profiles from '../screens/ProfileScreens';
import { PlayerScreen } from '../screens/PlayerScreen';
import { colors } from '../theme';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();
export const navigationRef = createNavigationContainerRef();

const appHeader = props => <AppHeader {...props} />;
const appTabBar = props => <AppTabBar {...props} />;

// [name, component, title key]
const SCREENS = [
  ['Alerts', Account.NotificationsScreen, 'tabs.Alerts'],
  ['Me', Profiles.MeScreen, 'me.title'],
  ['MyClubs', Clubs.ClubsScreen, 'club.mine'],
  ['ClubCategory', Explore.ClubCategoryScreen, 'screen.club'],
  ['Live', Explore.LiveScreen, 'discover.LiveTv'],
  ['MovieNews', Explore.MovieNewsScreen, 'discover.MovieNews'],
  ['AboutMe', Me.AboutMeScreen, 'me.about'],
  ['MyPosts', Me.MyPostsScreen, 'about.posts'],
  ['MyVideos', Me.MyVideosScreen, 'about.videos'],
  ['Achievements', Me.AchievementsScreen, 'about.achievements'],
  ['AppliedJobs', Jobs.AppliedJobsScreen, 'about.applied'],
  ['Post', Feed.PostScreen, 'screen.post'],
  ['Player', PlayerScreen, 'player.title'],
  ['CreatePost', Feed.CreatePostScreen, 'create.title'],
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

/** Share and settings at the top of My Profile. Settings opens About Me. */
function MeActions() {
  const { t, user, ready } = useApp();
  const navigation = useNavigation();
  if (!ready) return null;
  return (
    <Row style={styles.actions}>
      <IconButton icon="share-2" color={colors.cream} label={t('me.share')} onPress={() => Me.shareProfile(t, user)} />
      <IconButton icon="settings" color={colors.cream} label={t('me.about')} onPress={() => navigation.navigate('AboutMe')} />
    </Row>
  );
}
const meActions = () => <MeActions />;
const crown = () => <Icon name="crown" size={24} color={colors.accent} />;

// Create is the big button in the middle. It opens the post editor, so its screen is never shown.
const Nothing = () => null;
const LIVE_TITLES = { tv: 'discover.LiveTv', news: 'discover.LiveNews', fm: 'discover.LiveRadio' };

// The tabs from the client's Excel sheet. My Profile is in the menu at the top of Home.
const TABS = [
  ['Home', Feed.HomeScreen, 'house'],
  ['Clubs', Explore.ClubCategoriesScreen, 'users-round'],
  ['Create', Nothing, 'plus'],
  ['Tickets', Explore.BookTicketsScreen, 'ticket'],
  ['Discover', Explore.DiscoverScreen, 'compass'],
];

function Tabs() {
  const { t } = useApp();
  return (
    <Tab.Navigator
      tabBar={appTabBar}
      screenOptions={{
        header: appHeader,
        animation: reduceMotion() ? 'none' : 'shift',
        // Tabs that are out of sight stop re-rendering, so the visible one stays smooth.
        freezeOnBlur: true,
      }}
    >
      {TABS.map(([name, component, icon]) => (
        <Tab.Screen
          key={name}
          name={name}
          component={component}
          options={{
            title: t(`tabs.${name}`),
            tabBarLabel: t(`tabs.${name}`),
            tabBarIconName: icon,
            // Home draws its own header, with the banners and the logo.
            ...(name === 'Home' && { headerShown: false }),
            // Clubs draws its own header, with the logo.
            ...(name === 'Clubs' && { headerShown: false }),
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
    if (!pending.current) pending.current = takeNextScreen();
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
  // It waits until the slide (about 350 ms) has finished, so network replies don't interrupt the animation.
  const refresh = useRef(null);
  const changed = () => {
    openPending();
    clearTimeout(refresh.current);
    refresh.current = setTimeout(
      () => queryClient.refetchQueries({ type: 'active', stale: true }),
      450,
    );
  };
  useEffect(() => () => clearTimeout(refresh.current), []);

  // Loads the Clubs and Book Tickets tabs in the background, so they open without a spinner.
  useEffect(() => {
    if (status !== 'guest' && status !== 'signed_in') return;
    for (const path of ['/club-categories', '/tickets/cities']) {
      queryClient.prefetchQuery({ queryKey: ['get', path], queryFn: () => api.get(path), staleTime: 60_000 });
    }
  }, [status, queryClient]);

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
          // A longer, eased slide with the screen underneath moving a little too, the same on Android and iOS.
          animation: reduceMotion() ? 'none' : 'ios_from_right',
          freezeOnBlur: true,
        }}
      >
        {onboarding ? (
          <Stack.Screen
            name="Onboarding"
            component={OnboardingScreen}
            options={{ headerShown: false }}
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
                options={({ route }) => ({
                  title: name === 'Live' ? t(LIVE_TITLES[route.params?.kind] ?? title) : t(title),
                  ...(name === 'AboutMe' && { headerRight: crown }),
                  ...(name === 'Me' && { titleIcon: crown, headerRight: meActions }),
                  ...(RISE.includes(name) &&
                    !reduceMotion() && { animation: 'slide_from_bottom' }),
                })}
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
  actions: { gap: 0, paddingRight: 4 },
  error: { flex: 1, padding: 24, backgroundColor: colors.page },
});
