import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconGrip = (p: IconProps) => (
  <Icon {...p} stroke="none" fill="currentColor">
    {[4, 8, 12].map((y) =>
      [6, 10].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r={1.1} />)
    )}
  </Icon>
);

export const IconClose = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Icon>
);

export const IconMinimize = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 10.5h8" />
  </Icon>
);

export const IconSliders = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6" />
    <circle cx={10} cy={5} r={1.5} />
    <circle cx={6} cy={11} r={1.5} />
  </Icon>
);

export const IconQuests = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 4.5h6.5M7 8h6.5M7 11.5h4" />
    <path d="M2.5 4.5l1 1 1.8-2M2.5 8l1 1 1.8-2" />
    <circle cx={3.7} cy={11.5} r={0.9} />
  </Icon>
);

export const IconPlus = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Icon>
);

export const IconMinus = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 8h9" />
  </Icon>
);

export const IconCrosshair = (p: IconProps) => (
  <Icon {...p}>
    <circle cx={8} cy={8} r={4.5} />
    <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" />
    <circle cx={8} cy={8} r={0.6} fill="currentColor" />
  </Icon>
);

export const IconRadar = (p: IconProps) => (
  <Icon {...p}>
    <circle cx={8} cy={8} r={6} />
    <circle cx={8} cy={8} r={3} opacity={0.6} />
    <path d="M8 8l4.2-4.2" />
  </Icon>
);

export const IconMap = (p: IconProps) => (
  <Icon {...p}>
    <path d="M1.8 4l4-1.7 4.4 1.7 4-1.7v9.7l-4 1.7-4.4-1.7-4 1.7z" />
    <path d="M5.8 2.3v9.7M10.2 4v9.7" />
  </Icon>
);

export const IconSearch = (p: IconProps) => (
  <Icon {...p}>
    <circle cx={7} cy={7} r={4.2} />
    <path d="M10.2 10.2l3.3 3.3" />
  </Icon>
);

export const IconChevron = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 4l4 4-4 4" />
  </Icon>
);

export const IconTarget = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 14s4.5-4.1 4.5-7.5a4.5 4.5 0 10-9 0C3.5 9.9 8 14 8 14z" />
    <circle cx={8} cy={6.5} r={1.6} />
  </Icon>
);

export const IconLayers = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 2.5l6 3-6 3-6-3z" />
    <path d="M2 9l6 3 6-3" />
  </Icon>
);

export const IconClock = (p: IconProps) => (
  <Icon {...p}>
    <circle cx={8} cy={8} r={6} />
    <path d="M8 4.8V8l2.2 1.4" />
  </Icon>
);

export const IconRefresh = (p: IconProps) => (
  <Icon {...p}>
    <path d="M13 8a5 5 0 11-1.5-3.6" />
    <path d="M13 2.5v3h-3" />
  </Icon>
);

export const IconCamera = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 5.5h2.2l1.2-1.8h4.2l1.2 1.8h2.2v7h-11z" />
    <circle cx={8} cy={9} r={2.2} />
  </Icon>
);
