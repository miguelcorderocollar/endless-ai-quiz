/**
 * The fixed height of the panel the two tabs share, and the rule that keeps them
 * the same size.
 *
 * The web's mechanism is `min-h-[340px]` around each tab, so switching tabs
 * never moves the done list. Copying that literally did not work here: the chart
 * computed its height in raw pixels while the histogram hard-coded dp, so on a
 * 420dpi phone the distribution came out about three times taller, and the
 * panel then grew to fit it.
 *
 * So the panel is a fixed height and both visuals *fill* it — the chart's SVG is
 * the full panel, and the histogram takes whatever the axis and caption leave
 * over. That is the opposite of the web's `h-60`-in-`min-h-[340px]`, and
 * deliberately: on a 672px column the web's 100px of slack under the chart is
 * barely noticeable, while on a 372dp phone it was roughly 180dp of dead space
 * under the chart and none at all under the histogram. Equal boxes with one of
 * them mostly empty is not parity, it is the same bug wearing a fixed box.
 *
 * CSS px and dp are both device-independent units, so the web's numbers carry
 * over; the height does not, because the phone's column is less than half as
 * wide.
 */
export const PANEL_HEIGHT = 300;
