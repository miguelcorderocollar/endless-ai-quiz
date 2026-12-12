import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { PencilIcon, ResetIcon, SignOutIcon } from "@/components/icons";
import { colors, fonts, label } from "@/theme";

import { Note } from "./Note";
import { PrimaryButton } from "@/components/PrimaryButton";

/**
 * The identity header: "Playing as guest" with the way to sign in, or the
 * player's name with its three actions. The header decides nothing about who is
 * signed in; `useProfileData` does, and passes it down.
 */
export function ProfileHeader({
  showGuest,
  name,
  admin,
  anonymous,
  onEditName,
  onReset,
  onSignOut,
}: {
  showGuest: boolean;
  name: string | null;
  admin: boolean;
  anonymous: boolean;
  onEditName: () => void;
  onReset: () => void;
  onSignOut: () => void;
}) {
  if (showGuest) {
    return (
      <View>
        <Text style={styles.guestTitle}>Playing as guest</Text>
        <Note>
          Your Elo and done list live on this device only. Sign in to keep them
          on every device.
        </Note>
        <PrimaryButton
          text="sign in"
          accessibilityLabel="Sign in"
          onPress={() => router.push("/account")}
          style={styles.guestCta}
        />
      </View>
    );
  }
  return (
    <View style={styles.identity}>
      <View style={styles.identityRow}>
        <Text style={styles.name}>{name ?? "player"}</Text>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit display name"
            onPress={onEditName}
            hitSlop={12}
          >
            <PencilIcon stroke={colors.muted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reset progress"
            onPress={onReset}
            hitSlop={12}
          >
            <ResetIcon stroke={colors.fail} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sign out"
            onPress={onSignOut}
            hitSlop={12}
          >
            <SignOutIcon stroke={colors.muted} />
          </Pressable>
        </View>
      </View>
      {/* No handle here. It is the account's internal id — a player
          recognises themselves by their name, and `handle` was noise
          between the name and the Elo. The role marker stays, because
          "admin" is something a reader needs and an opaque id is not. */}
      {admin ? <Text style={[label, styles.handle]}>admin</Text> : null}
      {anonymous ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/account")}
          style={styles.anonymousNote}
        >
          <Text style={styles.anonymousLink}>
            anonymous session — add an email to keep this →
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  guestTitle: {
    fontFamily: fonts.display,
    fontSize: 30,
    color: colors.paper,
    marginTop: 12,
  },
  guestCta: { marginTop: 32, alignSelf: "flex-start" },
  identity: { marginTop: 12 },
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  },
  name: {
    fontFamily: fonts.display,
    fontSize: 30,
    color: colors.paper,
    flexShrink: 1,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
  },
  handle: { color: colors.muted, marginTop: 8 },
  anonymousNote: { marginTop: 8, alignSelf: "flex-start", paddingVertical: 4 },
  anonymousLink: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    color: colors.signal,
  },
});
