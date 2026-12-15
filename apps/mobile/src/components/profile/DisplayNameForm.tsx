import { rateLimitMessage } from "@shared/lib/answers/errors";
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";

import { saveDisplayName } from "@/lib/account";
import type { convexClient } from "@/lib/backend";
import { colors, fonts } from "@/theme";

import { PrimaryButton } from "@/components/PrimaryButton";

export function DisplayNameForm({
  client,
  current,
  onSaved,
}: {
  client: ReturnType<typeof convexClient>;
  current: string;
  onSaved: () => void;
}) {
  const [name, setName] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <View style={styles.form}>
      <TextInput
        value={name}
        onChangeText={setName}
        maxLength={40}
        placeholder="what should we call you"
        placeholderTextColor="rgba(111,117,128,0.5)"
        accessibilityLabel="Display name"
        style={styles.input}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton
        text={busy ? "saving…" : "save"}
        accessibilityLabel="Save display name"
        disabled={busy || client === null}
        onPress={() => {
          if (!client) return;
          setBusy(true);
          setError(null);
          void saveDisplayName(client, name).then(
            () => onSaved(),
            (cause: unknown) => {
              setBusy(false);
              setError(
                rateLimitMessage(cause) ?? (cause instanceof Error ? cause.message : "Could not save."),
              );
            },
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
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
});
