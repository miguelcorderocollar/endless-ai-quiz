import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { resetProgress } from "@/lib/account";
import type { convexClient } from "@/lib/backend";
import { colors, fonts, label } from "@/theme";

import { Note } from "./Note";

export function ResetConfirm({
  client,
  onCancel,
  onDone,
}: {
  client: ReturnType<typeof convexClient>;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <View style={styles.form}>
      <Note>
        This deletes every answer you have given: Elo drops back to 1000, your
        streak, per-category accuracy, and done list are wiped. Your account,
        handle, and role stay.{" "}
        <Text style={styles.fail}>There is no undo.</Text>
      </Note>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Yes, reset everything"
          accessibilityState={{ disabled: busy }}
          disabled={busy || client === null}
          onPress={() => {
            if (!client) return;
            setBusy(true);
            setError(null);
            void resetProgress(client).then(
              () => onDone(),
              (cause: unknown) => {
                setBusy(false);
                setError(
                  cause instanceof Error ? cause.message : "Could not reset.",
                );
              },
            );
          }}
          style={({ pressed }) => [styles.danger, pressed && styles.dangerPressed]}
        >
          <Text style={styles.dangerLabel}>
            {busy ? "resetting…" : "yes, reset everything"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          onPress={onCancel}
          hitSlop={8}
        >
          <Text style={[label, styles.cancel]}>cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  error: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: colors.fail,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
  },
  danger: {
    alignSelf: "flex-start",
    backgroundColor: colors.fail,
    borderWidth: 1,
    borderColor: colors.fail,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  dangerPressed: { backgroundColor: colors.paper, borderColor: colors.paper },
  dangerLabel: { ...label, color: colors.ink },
  cancel: { color: colors.muted },
  fail: { color: colors.fail },
});
