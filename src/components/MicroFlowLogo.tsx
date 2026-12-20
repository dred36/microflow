/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId } from 'react';

interface MicroFlowLogoProps {
  className?: string;
}

/**
 * Custom MicroFlow brand mark (Option B — "Flowing Wafer M"):
 * Matte notched silicon wafer disc cut by a layered teal-to-indigo "M"
 * flow ribbon that exits slightly past the rim as a clean diagonal arrow.
 */
export const MicroFlowLogo: React.FC<MicroFlowLogoProps> = ({
  className = 'w-7 h-7',
}) => {
  const uid = useId().replace(/:/g, '');
  const gradMainId = `mf-optb-main-${uid}`;
  const gradFoldId = `mf-optb-fold-${uid}`;
  const waferClipId = `mf-optb-clip-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 40"
      fill="none"
      className={className}
      role="img"
      aria-label="MicroFlow logo"
    >
      <defs>
        <linearGradient id={gradMainId} x1="8" y1="29" x2="35" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#06b6d4" />
          <stop offset="48%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#6366f1" />
        </linearGradient>
        <linearGradient id={gradFoldId} x1="14" y1="22" x2="29" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0ea5e9" />
          <stop offset="55%" stopColor="#3b82f6" />
          <stop offset="100%" stopColor="#6366f1" />
        </linearGradient>
        <clipPath id={waferClipId}>
          {/* Circular silicon wafer disc with flat bottom notch */}
          <path d="M 16.5 34.0 A 14.5 14.5 0 1 1 23.5 34.0 L 23.5 32.3 Q 23.5 31.4 22.5 31.4 L 17.5 31.4 Q 16.5 31.4 16.5 32.3 Z" />
        </clipPath>
      </defs>

      {/* Dark slate rounded badge */}
      <rect
        x="1"
        y="1"
        width="38"
        height="38"
        rx="9"
        fill="#0f172a"
        stroke="#1e293b"
        strokeWidth="1.4"
      />

      {/* Matte dark slate-blue notched silicon wafer disc */}
      <g clipPath={`url(#${waferClipId})`}>
        <rect x="0" y="0" width="40" height="40" fill="#2c3c55" />
        {/* Subtle lower-right tonal plane along the flow cut */}
        <path d="M 6 33 L 34 6 L 40 40 L 0 40 Z" fill="#233146" />
      </g>

      {/* Dark negative-space channel cutting under the M ribbon */}
      <path
        d="M 11.4 28.4 L 13.4 26.4 Q 14.2 25.6 14.2 24.4 L 14.2 18.6 Q 14.2 17.2 15.6 17.4 Q 16.2 17.5 16.8 18.1 L 19.6 20.9 Q 20.4 21.7 21.2 20.9 L 30.2 11.9"
        stroke="#0f172a"
        strokeWidth="6.0"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Secondary lower layered ribbon fold + right vertical M leg */}
      <path
        d="M 15.5 22.2 L 19.6 26.3 Q 20.6 27.3 21.7 26.2 L 26.5 21.4 L 26.5 28.4"
        stroke="#0f172a"
        strokeWidth="5.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 15.6 22.1 L 19.6 26.1 Q 20.5 27.0 21.5 26.0 L 26.6 20.9 L 26.6 28.0"
        stroke={`url(#${gradFoldId})`}
        strokeWidth="3.4"
        strokeLinecap="butt"
        strokeLinejoin="round"
      />

      {/* Primary layered M flow ribbon rising out past wafer rim */}
      <path
        d="M 10.6 29.2 L 13.0 26.8 Q 13.8 26.0 13.8 24.8 L 13.8 17.9 Q 13.8 16.5 15.2 16.7 Q 15.9 16.8 16.5 17.4 L 19.6 20.5 Q 20.4 21.3 21.2 20.5 L 30.4 11.3"
        stroke={`url(#${gradMainId})`}
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Clean diagonal exit arrow head */}
      <path
        d="M 33.4 8.3 L 26.8 9.9 L 31.8 14.9 Z"
        fill="#7c73f8"
        stroke="#0f172a"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
    </svg>
  );
};
