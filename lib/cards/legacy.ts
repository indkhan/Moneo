import type { CardProps } from "./engine";

export type LegacySize = string | null;

export const cardProps = (props: Omit<CardProps, "size">, legacySize: LegacySize): CardProps => legacySize ? { ...props, size: legacySize } : props;
