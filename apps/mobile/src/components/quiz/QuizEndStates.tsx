import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { colors, fonts, label } from "@/theme";

import { ActionButton } from "./ActionButton";

/** The bank is complete: every question in the filter has been answered right. */
export function Exhausted() {
  return (
    <EndState
      kicker="bank complete"
      title="Every question, answered right"
      action="see your done list"
      onAction={() => router.push("/profile")}
    />
  );
}

/** The filter matches no question at all. */
export function EmptyFilter() {
  return (
    <EndState
      kicker="empty bank"
      title="Nothing in these categories yet"
      action="pick other categories"
      onAction={() => router.push("/categories")}
    />
  );
}

/** The bundled bank did not parse. */
export function ErrorPanel({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <EndState
      kicker="couldn't start"
      title="The question bank would not load"
      copy={message}
      action="try again"
      onAction={onRetry}
    />
  );
}

function EndState({
  kicker,
  title,
  copy,
  action,
  onAction,
}: {
  kicker: string;
  title: string;
  copy?: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <View style={styles.body}>
      <Text style={[label, styles.kicker]}>{kicker}</Text>
      <Text style={styles.title}>{title}</Text>
      {copy ? <Text style={styles.copy}>{copy}</Text> : null}
      <ActionButton text={action} onPress={onAction} style={styles.action} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, paddingTop: 12, paddingBottom: 32 },
  kicker: { color: colors.muted },
  title: {
    fontFamily: fonts.display,
    fontSize: 30,
    color: colors.paper,
    marginTop: 12,
  },
  copy: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 23,
    color: colors.muted,
    marginTop: 16,
  },
  action: { alignSelf: "flex-start", marginTop: 32 },
});
