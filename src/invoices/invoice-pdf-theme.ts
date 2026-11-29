const defaultPrimaryColor = '#1F8FE5';

const rgb = (color: string) =>
  [1, 3, 5].map((offset) =>
    Number.parseInt(color.slice(offset, offset + 2), 16),
  );

// Use the same sRGB tint/shade approach as the bimbel's web theme, with print
// backgrounds and text sizes determining the required shade.
const mix = (color: string, target: number, amount: number) =>
  `#${rgb(color)
    .map((channel) =>
      Math.round(channel + (target - channel) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`.toUpperCase();

function luminance(color: string): number {
  const channels = rgb(color).map((channel) => {
    const scaled = channel / 255;
    return scaled <= 0.04045
      ? scaled / 12.92
      : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function readableAccent(color: string, backgrounds: string[], minimum: number) {
  for (let step = 0; step <= 100; step++) {
    const candidate = mix(color, 0, step / 100);
    const foreground = luminance(candidate);
    if (
      backgrounds.every((background) => {
        const behind = luminance(background);
        return (
          (Math.max(foreground, behind) + 0.05) /
            (Math.min(foreground, behind) + 0.05) >=
          minimum
        );
      })
    )
      return candidate;
  }
  return '#000000';
}

export function invoicePdfColors(input: string) {
  const primary = /^#[0-9a-f]{6}$/i.test(input)
    ? input.toUpperCase()
    : defaultPrimaryColor;
  const header = mix(primary, 255, 0.9);
  return {
    accent: readableAccent(primary, ['#FFFFFF'], 3),
    accentText: readableAccent(primary, ['#FFFFFF', header], 4.5),
    header,
    text: '#4b4b4b',
    muted: '#707070',
    rule: '#b5b5b5',
  };
}
