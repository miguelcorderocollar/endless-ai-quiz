import { forwardRef } from "react";
import { Text as RNText, TextInput as RNTextInput } from "react-native";
import type { TextInputProps, TextProps } from "react-native";

import { MAX_FONT_SIZE_MULTIPLIER } from "@/theme";

/**
 * `Text` and `TextInput` with the shared font-scale cap applied.
 *
 * Android scales text with the system font size, and an uncapped 30dp question
 * becomes 39dp at 1.3, which no longer fits a phone screen with its four
 * options. The cap is a default, so a screen that has a real reason can still
 * pass its own `maxFontSizeMultiplier`. React 19 ignores `defaultProps` on
 * function components, hence a wrapper rather than patching RN's.
 *
 * Import these instead of the `react-native` ones, in every screen.
 */
export const Text = forwardRef<RNText, TextProps>(function Text(props, ref) {
  return <RNText ref={ref} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} {...props} />;
});

export const TextInput = forwardRef<RNTextInput, TextInputProps>(function TextInput(props, ref) {
  return <RNTextInput ref={ref} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} {...props} />;
});
