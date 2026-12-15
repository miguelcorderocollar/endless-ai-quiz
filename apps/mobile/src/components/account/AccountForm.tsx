import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import type { Flow } from "@/lib/authErrors";
import { colors, fonts, label } from "@/theme";

/**
 * The web's `SignInForm` (`src/components/Account.tsx`) in native views,
 * keeping its look: underline-only inputs with the field name as the
 * placeholder, a filled-signal submit, and the flow swap and "forget me" links
 * underneath. All state lives in the screen; this only lays it out.
 */
export function AccountForm({
  flow,
  email,
  password,
  error,
  busy,
  signedIn,
  onEmail,
  onPassword,
  onSubmit,
  onSwapFlow,
  onForget,
}: {
  flow: Flow;
  email: string;
  password: string;
  error: string | null;
  busy: boolean;
  signedIn: boolean;
  onEmail: (value: string) => void;
  onPassword: (value: string) => void;
  onSubmit: () => void;
  onSwapFlow: () => void;
  onForget: () => void;
}) {
  return (
    <View style={styles.form}>
      <Field
        name="email"
        value={email}
        onChangeText={onEmail}
        placeholder="email"
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        testID="auth-email"
      />
      <Field
        name="password"
        value={password}
        onChangeText={onPassword}
        placeholder="password (8+)"
        secureTextEntry
        autoCapitalize="none"
        autoComplete={flow === "signUp" ? "new-password" : "current-password"}
        testID="auth-password"
      />

      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={flow === "signIn" ? "Sign in" : "Create account"}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onSubmit}
        style={({ pressed }) => [
          styles.submit,
          pressed && styles.submitPressed,
          busy && styles.busy,
        ]}
      >
        {busy ? (
          <ActivityIndicator color={colors.ink} />
        ) : (
          <Text style={styles.submitLabel}>
            {flow === "signIn" ? "sign in" : "create account"}
          </Text>
        )}
      </Pressable>

      <View style={styles.links}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            flow === "signIn" ? "Create a new account" : "Sign in instead"
          }
          onPress={onSwapFlow}
          hitSlop={8}
        >
          <Text style={styles.link}>
            {flow === "signIn" ? "new here? sign up" : "have an account? sign in"}
          </Text>
        </Pressable>

        {signedIn ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sign out"
            onPress={onForget}
            hitSlop={8}
          >
            <Text style={[styles.link, styles.faint]}>forget me</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function Field({
  name,
  testID,
  ...input
}: { name: string; testID: string } & React.ComponentProps<typeof TextInput>) {
  return (
    <TextInput
      {...input}
      testID={testID}
      accessibilityLabel={name}
      style={styles.input}
      placeholderTextColor="rgba(111,117,128,0.5)"
      autoCorrect={false}
    />
  );
}

const styles = StyleSheet.create({
  form: { maxWidth: 320, gap: 12 },
  // The web underlines rather than boxes its fields: a transparent background
  // and a bottom border, with the field name as the placeholder.
  input: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.paper,
    backgroundColor: "transparent",
    borderBottomWidth: 1,
    borderBottomColor: colors.inkLine,
    paddingVertical: 6,
  },
  error: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: colors.fail,
  },
  submit: {
    marginTop: 4,
    alignSelf: "flex-start",
    backgroundColor: colors.signal,
    borderWidth: 1,
    borderColor: colors.signal,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  submitPressed: { backgroundColor: colors.paper, borderColor: colors.paper },
  busy: { opacity: 0.7 },
  submitLabel: { ...label, color: colors.ink },
  links: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 14,
  },
  link: { ...label, color: colors.muted },
  faint: { color: "rgba(111,117,128,0.6)" },
});
