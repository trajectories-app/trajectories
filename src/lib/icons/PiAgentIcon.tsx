import type { SVGProps } from "react";

/**
 * Outline adaptation of Pi's official logo geometry.
 *
 * Source: https://pi.dev/logo-auto.svg
 * Pi is Copyright (c) 2025 Mario Zechner and distributed under the MIT License.
 */
export function PiAgentIcon({
  size = 24,
  strokeWidth = 2,
  ...props
}: SVGProps<SVGSVGElement> & {
  size?: string | number;
  strokeWidth?: string | number;
}) {
  return (
    <svg
      {...props}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M5 5h10.5v7H12v3.5H8.5V19H5V5Zm3.5 3.5V12H12V8.5H8.5Z" />
      <path d="M15.5 12H19v7h-3.5v-7Z" />
    </svg>
  );
}
