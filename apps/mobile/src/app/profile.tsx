import { useAuthActions } from "@convex-dev/auth/react";
import { router } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";

import { Popup } from "@/components/Popup";
import { ScreenFrame } from "@/components/ScreenFrame";
import { DisplayNameForm } from "@/components/profile/DisplayNameForm";
import { DoneListSection } from "@/components/profile/DoneListSection";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import { ResetConfirm } from "@/components/profile/ResetConfirm";
import { StatsTabs } from "@/components/profile/StatsTabs";
import { forgetProfile } from "@/lib/account";
import { clearOutbox } from "@/lib/outbox";
import { EMPTY_PROGRESS, progressStore, updateProgress } from "@/lib/progress";
import { useProfileData } from "@/lib/useProfileData";
import { colors, fonts, label } from "@/theme";

/**
 * The web profile (`src/app/profile/page.tsx`), screen for screen: the identity
 * header with its three actions, the Elo block, the you / all-players tabs over
 * the chart and the distribution, then the browsable done list. This file only
 * composes: the data and its two sources of truth are `useProfileData`
 * (`lib/`), the sections are in `components/profile`.
 */
export default function ProfileScreen() {
  const data = useProfileData();
  const { signOut } = useAuthActions();
  const [popup, setPopup] = useState<"name" | "reset" | null>(null);
  const { client, guest, displayMe } = data;

  const signOutAndLeave = useCallback(() => {
    forgetProfile();
    void signOut();
    router.replace("/");
  }, [signOut]);

  // Nothing to show until the progress store has been read: the whole screen is
  // built out of those numbers, and a frame at 1000/0/0 reads as a real record.
  if (!progressStore.isHydrated()) return null;

  return (
    <ScreenFrame
      onClose={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      overlay={
        <>
          {popup === "name" && !guest && displayMe ? (
            <Popup label="profile" title="Display name" onClose={() => setPopup(null)}>
              <DisplayNameForm
                client={client}
                current={displayMe.displayName ?? ""}
                onSaved={() => setPopup(null)}
              />
            </Popup>
          ) : null}

          {popup === "reset" && !guest ? (
            <Popup label="danger zone" title="Reset progress?" onClose={() => setPopup(null)}>
              <ResetConfirm
                client={client}
                onCancel={() => setPopup(null)}
                onDone={() => {
                  setPopup(null);
                  clearOutbox();
                  updateProgress({ ...EMPTY_PROGRESS });
                  router.replace("/");
                }}
              />
            </Popup>
          ) : null}
        </>
      }
    >
      <Text style={[label, styles.kicker]}>profile</Text>

      {data.headerPending ? null : (
        <ProfileHeader
          showGuest={data.showGuest}
          name={data.name}
          admin={displayMe?.role === "admin"}
          anonymous={data.anonymous}
          onEditName={() => setPopup("name")}
          onReset={() => setPopup("reset")}
          onSignOut={signOutAndLeave}
        />
      )}

      <StatsTabs data={data} />

      <DoneListSection
        questions={data.questions}
        doneList={data.doneList}
        attempts={data.attempts}
        correct={data.correct}
        answered={data.answered}
      />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Keep playing"
        onPress={() => router.replace("/")}
        style={({ pressed }) => [
          styles.keepPlaying,
          pressed && styles.keepPlayingPressed,
        ]}
      >
        <Text style={[label, styles.keepPlayingLabel]}>← keep playing</Text>
      </Pressable>

      <Text style={styles.footnote}>
        {data.isAuthenticated
          ? "Signed in. Your Elo, streak and done list are on the server."
          : "Progress is stored on this device only. No account, no leaderboard."}
      </Text>
    </ScreenFrame>
  );
}

const styles = StyleSheet.create({
  kicker: { color: colors.muted },
  keepPlaying: { marginTop: 40, alignSelf: "flex-start", paddingVertical: 8 },
  keepPlayingPressed: { opacity: 0.6 },
  keepPlayingLabel: { color: colors.muted },
  footnote: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 20,
    color: colors.muted,
    marginTop: 24,
  },
});
