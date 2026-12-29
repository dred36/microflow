/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Material } from '../types/microfab';
import { DEFAULT_MATERIALS } from '../lib/materials';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RASTER_TILE_SCALE = 4; // 48x48 px tile for 12x12 SVG units (crisp up to 4x zoom)
const rasterPatternCache = new Map<string, string>();

function getPatternMaterials(materials: Material[]): Material[] {
  const materialIds = new Set(materials.map((m) => m.id));
  return [
    ...materials,
    ...DEFAULT_MATERIALS.filter((m) => !materialIds.has(m.id)),
  ];
}

function getRasterizedPatternDataUrl(color: string, pattern: Material['pattern']): string | null {
  if (typeof document === 'undefined') return null;
  const cacheKey = `${color}|${pattern}`;
  const cached = rasterPatternCache.get(cacheKey);
  if (cached) return cached;

  try {
    const canvas = document.createElement('canvas');
    const size = 12 * RASTER_TILE_SCALE;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.scale(RASTER_TILE_SCALE, RASTER_TILE_SCALE);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 12, 12);

    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#000000';

    if (pattern === 'diagonal-right') {
      ctx.globalAlpha = 0.2;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(12, 12);
      ctx.moveTo(-12, 0);
      ctx.lineTo(12, 24);
      ctx.moveTo(0, -12);
      ctx.lineTo(24, 12);
      ctx.stroke();
    } else if (pattern === 'diagonal-left') {
      ctx.globalAlpha = 0.2;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(0, 12);
      ctx.moveTo(24, 0);
      ctx.lineTo(0, 24);
      ctx.moveTo(12, -12);
      ctx.lineTo(-12, 12);
      ctx.stroke();
    } else if (pattern === 'crosshatch') {
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(12, 12);
      ctx.moveTo(12, 0);
      ctx.lineTo(0, 12);
      ctx.moveTo(-12, 0);
      ctx.lineTo(12, 24);
      ctx.moveTo(0, -12);
      ctx.lineTo(24, 12);
      ctx.moveTo(24, 0);
      ctx.lineTo(0, 24);
      ctx.moveTo(12, -12);
      ctx.lineTo(-12, 12);
      ctx.stroke();
    } else if (pattern === 'dots') {
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.arc(6, 6, 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (pattern === 'horizontal') {
      ctx.globalAlpha = 0.2;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(12, 6);
      ctx.stroke();
    } else if (pattern === 'vertical') {
      ctx.globalAlpha = 0.2;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(6, 12);
      ctx.stroke();
    } else if (pattern === 'stipple') {
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.arc(3, 3, 1, 0, Math.PI * 2);
      ctx.arc(9, 9, 1, 0, Math.PI * 2);
      ctx.fill();
    }

    const dataUrl = canvas.toDataURL('image/png');
    rasterPatternCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

/**
 * Replaces rasterized <image> tiles in a cloned export SVG back with pure vector
 * pattern primitives so downloaded SVG files remain 100% vector graphics.
 */
export function restoreVectorPatternsInSvg(
  svgEl: SVGSVGElement,
  materials: Material[],
  idPrefix = ''
): void {
  const patternMaterials = getPatternMaterials(materials);
  const doc = svgEl.ownerDocument;
  if (!doc) return;

  for (const mat of patternMaterials) {
    const patternId = `${idPrefix}mat-fill-${mat.id}`;
    const patternEl = svgEl.querySelector(`[id="${CSS.escape ? CSS.escape(patternId) : patternId}"]`);
    if (!patternEl) continue;

    while (patternEl.firstChild) {
      patternEl.removeChild(patternEl.firstChild);
    }

    const bg = doc.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('width', '12');
    bg.setAttribute('height', '12');
    bg.setAttribute('fill', mat.color);
    patternEl.appendChild(bg);

    if (mat.pattern === 'diagonal-right') {
      const line = doc.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', '0');
      line.setAttribute('y1', '0');
      line.setAttribute('x2', '12');
      line.setAttribute('y2', '12');
      line.setAttribute('stroke', '#000');
      line.setAttribute('stroke-width', '1.2');
      line.setAttribute('stroke-opacity', '0.2');
      patternEl.appendChild(line);
    } else if (mat.pattern === 'diagonal-left') {
      const line = doc.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', '12');
      line.setAttribute('y1', '0');
      line.setAttribute('x2', '0');
      line.setAttribute('y2', '12');
      line.setAttribute('stroke', '#000');
      line.setAttribute('stroke-width', '1.2');
      line.setAttribute('stroke-opacity', '0.2');
      patternEl.appendChild(line);
    } else if (mat.pattern === 'crosshatch') {
      const path = doc.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M 0 0 L 12 12 M 12 0 L 0 12');
      path.setAttribute('stroke', '#000');
      path.setAttribute('stroke-width', '1');
      path.setAttribute('stroke-opacity', '0.22');
      patternEl.appendChild(path);
    } else if (mat.pattern === 'dots') {
      const circle = doc.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', '6');
      circle.setAttribute('cy', '6');
      circle.setAttribute('r', '1.5');
      circle.setAttribute('fill', '#000');
      circle.setAttribute('fill-opacity', '0.25');
      patternEl.appendChild(circle);
    } else if (mat.pattern === 'horizontal') {
      const line = doc.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', '0');
      line.setAttribute('y1', '6');
      line.setAttribute('x2', '12');
      line.setAttribute('y2', '6');
      line.setAttribute('stroke', '#000');
      line.setAttribute('stroke-width', '1');
      line.setAttribute('stroke-opacity', '0.2');
      patternEl.appendChild(line);
    } else if (mat.pattern === 'vertical') {
      const line = doc.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', '6');
      line.setAttribute('y1', '0');
      line.setAttribute('x2', '6');
      line.setAttribute('y2', '12');
      line.setAttribute('stroke', '#000');
      line.setAttribute('stroke-width', '1');
      line.setAttribute('stroke-opacity', '0.2');
      patternEl.appendChild(line);
    } else if (mat.pattern === 'stipple') {
      const c1 = doc.createElementNS(SVG_NS, 'circle');
      c1.setAttribute('cx', '3');
      c1.setAttribute('cy', '3');
      c1.setAttribute('r', '1');
      c1.setAttribute('fill', '#000');
      c1.setAttribute('fill-opacity', '0.25');
      patternEl.appendChild(c1);
      const c2 = doc.createElementNS(SVG_NS, 'circle');
      c2.setAttribute('cx', '9');
      c2.setAttribute('cy', '9');
      c2.setAttribute('r', '1');
      c2.setAttribute('fill', '#000');
      c2.setAttribute('fill-opacity', '0.25');
      patternEl.appendChild(c2);
    }
  }
}

interface SvgPatternsProps {
  materials: Material[];
  idPrefix?: string;
  rasterize?: boolean;
}

export const SvgPatterns: React.FC<SvgPatternsProps> = React.memo(
  ({ materials, idPrefix = '', rasterize = false }) => {
    const patternMaterials = getPatternMaterials(materials);

    return (
      <defs>
        {/* Universal Hatch Patterns (only emitted on unprefixed primary canvas) */}
        {!idPrefix && (
          <>
            <pattern
              id="pattern-diagonal-right"
              width="10"
              height="10"
              patternTransform="rotate(45 0 0)"
              patternUnits="userSpaceOnUse"
            >
              <line x1="0" y1="0" x2="0" y2="10" stroke="#000" strokeWidth="1.2" strokeOpacity="0.25" />
            </pattern>

            <pattern
              id="pattern-diagonal-left"
              width="10"
              height="10"
              patternTransform="rotate(-45 0 0)"
              patternUnits="userSpaceOnUse"
            >
              <line x1="0" y1="0" x2="0" y2="10" stroke="#000" strokeWidth="1.2" strokeOpacity="0.25" />
            </pattern>

            <pattern
              id="pattern-crosshatch"
              width="12"
              height="12"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 0 0 L 12 12 M 12 0 L 0 12"
                stroke="#000"
                strokeWidth="1"
                strokeOpacity="0.25"
              />
            </pattern>

            <pattern
              id="pattern-dots"
              width="10"
              height="10"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="5" cy="5" r="1.5" fill="#000" fillOpacity="0.28" />
            </pattern>

            <pattern
              id="pattern-horizontal"
              width="8"
              height="6"
              patternUnits="userSpaceOnUse"
            >
              <line x1="0" y1="3" x2="8" y2="3" stroke="#000" strokeWidth="1" strokeOpacity="0.25" />
            </pattern>

            <pattern
              id="pattern-vertical"
              width="6"
              height="8"
              patternUnits="userSpaceOnUse"
            >
              <line x1="3" y1="0" x2="3" y2="8" stroke="#000" strokeWidth="1" strokeOpacity="0.25" />
            </pattern>

            <pattern
              id="pattern-stipple"
              width="14"
              height="14"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="2" cy="2" r="1" fill="#000" fillOpacity="0.3" />
              <circle cx="9" cy="7" r="1" fill="#000" fillOpacity="0.3" />
              <circle cx="4" cy="11" r="1" fill="#000" fillOpacity="0.3" />
            </pattern>

            <pattern
              id="anneal-state-overlay"
              width="8"
              height="8"
              patternTransform="rotate(-35 0 0)"
              patternUnits="userSpaceOnUse"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="8"
                stroke="#f59e0b"
                strokeWidth="1.4"
                strokeOpacity="0.38"
              />
              <line
                x1="4"
                y1="0"
                x2="4"
                y2="8"
                stroke="#fff"
                strokeWidth="0.9"
                strokeOpacity="0.22"
              />
            </pattern>
          </>
        )}

        {/* Material Specific Composite Patterns (Base color + Hatch) */}
        {patternMaterials.map((mat) => {
          const patternId = `${idPrefix}mat-fill-${mat.id}`;
          const tileUrl = rasterize ? getRasterizedPatternDataUrl(mat.color, mat.pattern) : null;

          if (tileUrl) {
            return (
              <pattern
                key={mat.id}
                id={patternId}
                width="12"
                height="12"
                patternUnits="userSpaceOnUse"
              >
                <image href={tileUrl} x="0" y="0" width="12" height="12" />
              </pattern>
            );
          }

          return (
            <pattern
              key={mat.id}
              id={patternId}
              width="12"
              height="12"
              patternUnits="userSpaceOnUse"
            >
              {/* Background color */}
              <rect width="12" height="12" fill={mat.color} />

              {/* Pattern overlay */}
              {mat.pattern === 'diagonal-right' && (
                <line x1="0" y1="0" x2="12" y2="12" stroke="#000" strokeWidth="1.2" strokeOpacity="0.2" />
              )}
              {mat.pattern === 'diagonal-left' && (
                <line x1="12" y1="0" x2="0" y2="12" stroke="#000" strokeWidth="1.2" strokeOpacity="0.2" />
              )}
              {mat.pattern === 'crosshatch' && (
                <path d="M 0 0 L 12 12 M 12 0 L 0 12" stroke="#000" strokeWidth="1" strokeOpacity="0.22" />
              )}
              {mat.pattern === 'dots' && (
                <circle cx="6" cy="6" r="1.5" fill="#000" fillOpacity="0.25" />
              )}
              {mat.pattern === 'horizontal' && (
                <line x1="0" y1="6" x2="12" y2="6" stroke="#000" strokeWidth="1" strokeOpacity="0.2" />
              )}
              {mat.pattern === 'vertical' && (
                <line x1="6" y1="0" x2="6" y2="12" stroke="#000" strokeWidth="1" strokeOpacity="0.2" />
              )}
              {mat.pattern === 'stipple' && (
                <>
                  <circle cx="3" cy="3" r="1" fill="#000" fillOpacity="0.25" />
                  <circle cx="9" cy="9" r="1" fill="#000" fillOpacity="0.25" />
                </>
              )}
            </pattern>
          );
        })}

        {/* Markers for dimension callouts */}
        {!idPrefix && (
          <>
            <marker
              id="arrow-start"
              markerWidth="8"
              markerHeight="8"
              refX="4"
              refY="4"
              orient="auto"
            >
              <path d="M 7 1 L 1 4 L 7 7 Z" fill="#475569" />
            </marker>

            <marker
              id="arrow-end"
              markerWidth="8"
              markerHeight="8"
              refX="4"
              refY="4"
              orient="auto"
            >
              <path d="M 1 1 L 7 4 L 1 7 Z" fill="#475569" />
            </marker>
          </>
        )}
      </defs>
    );
  }
);
