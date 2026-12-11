import { useAuthActions, useConvexAuth } from "@convex-dev/auth/react";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AccountForm } from "@/components/account/AccountForm";
import { forgetProfile } from "@/lib/account";
import { friendlyError, type Flow } from "@/lib/authErrors";
import { convexClient } from "@/lib/backend";
import { BOTTOM_INSET, colors, fonts, GUTTER, label } from "@/theme";

/**
 * Sign-in and sign-up, in the web's look (`AccountForm`). Email and password
 * only. No verification and no reset, because both need a sending domain the
 * project does not have — which is why the server-side Password provider is
 * configured that way (#2).
 *
 * The one thing that must match exactly is the *payload*, not the pixels.
 * Convex Auth reads a `flow` field out of the submitted params, and a hidden
 * `<input name="flow">` in the web form is where it comes from. Leave it out and
 * the library assumes `signUp`, so signing in with an existing account runs the
 * signup password rules and fails with a length complaint about a password that
 * is perfectly long enough.
 */
export default function AccountScreen() {
  const { signIn, signOut } = useAuthActions();
  const { isAuthenticated } = useConvexAuth();
  const [flow, setFlow] = useState<Flow>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const client = convexClient();

  // Arriving here with a live session means the deep link or a restored
  // session sent you to sign in for no reason. Send them somewhere useful.
  useEffect(() => {
    if (isAuthenticated) router.dismissTo("/");
  }, [isAuthenticated]);

  const submit = useCallback(() => {
    if (busy) return;
    if (client === null) {
      setError("No backend configured for this build.");
      return;
    }
    setBusy(true);
    setError(null);

    // A plain object, not a FormData: the library only calls `.entries()` when
    // it is handed a real FormData, and React Native's FormData has no `.get()`
    // anyway, so the object is the reliable path on this platform. `flow` is
    // the field the web form supplies via a hidden input.
    //
    // No claim here. Landing on `/` mounts the app shell, whose
    // `ClaimOnSignIn` runs `syncOnSignIn` once per sign-in — the single place
    // the claim happens, including for a session restored from storage.
    // Claiming here as well ran it twice per sign-in; `claimProgress` is
    // idempotent so the only symptom was a wasted round trip, but a
    // check-then-insert run twice is a duplicate-`userStats` race waiting for
    // a slow network.
    void signIn("password", { email: email.trim(), password, flow }).then(
      () => {
        setBusy(false);
        router.dismissTo("/");
      },
      (cause: unknown) => {
        setBusy(false);
        setError(friendlyError(cause, flow));
      },
    );
  }, [busy, client, email, flow, password, signIn]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.bar}>
          <Text style={styles.title}>Account</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={() => router.back()}
            hitSlop={12}
          >
            <Text style={styles.muted}>close</Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={[label, styles.kicker]}>
            {flow === "signIn" ? "sign in" : "create account"}
          </Text>
          <Text style={styles.headline}>
            {flow === "signIn"
              ? "Sign in to Endless AI"
              : "Keep your Elo everywhere"}
          </Text>
          <Text style={styles.copy}>
            One account keeps your Elo, streak and done list on every device.
            Guests keep playing locally — nothing is lost by waiting.
          </Text>

          <AccountForm
            flow={flow}
            email={email}
            password={password}
            error={error}
            busy={busy}
            signedIn={isAuthenticated}
            onEmail={setEmail}
            onPassword={setPassword}
            onSubmit={submit}
            onSwapFlow={() => {
              setFlow(flow === "signIn" ? "signUp" : "signIn");
              setError(null);
            }}
            onForget={() => {
              // Drop the cached identity too, so the masthead goes back to
              // "sign in" immediately rather than showing the name of an
              // account that no longer has a session.
              forgetProfile();
              void signOut();
              router.dismissTo("/");
            }}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: colors.ink },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: GUTTER,
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.inkLine,
  },
  title: { fontFamily: fonts.display, fontSize: 26, color: colors.paper },
  muted: { ...label, color: colors.muted },
  body: { padding: GUTTER, paddingTop: 40, paddingBottom: BOTTOM_INSET },
  kicker: { color: colors.muted },
  headline: {
    fontFamily: fonts.display,
    fontSize: 30,
    color: colors.paper,
    marginTop: 10,
  },
  copy: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 22,
    color: colors.muted,
    marginTop: 14,
    marginBottom: 36,
  },
});
