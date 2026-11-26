import { useId } from 'react';
import { cx } from './ui';

/** Logo : le drapeau du trou en forme de bulle de discussion (golf entre amis, invitation). Même dessin que resources/icon.svg */
export function Logo({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 1024 1024" className={cx('size-8', className)} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#23704f" />
          <stop offset="1" stopColor="#0b241c" />
        </linearGradient>
        <radialGradient id={`${id}ball`} cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.75" stopColor="#eef2ef" />
          <stop offset="1" stopColor="#bfcac3" />
        </radialGradient>
      </defs>
      <rect width="1024" height="1024" rx="288" fill={`url(#${id}bg)`} />
      <ellipse cx="380" cy="812" rx="150" ry="40" fill="#071812" />
      <rect x="358" y="196" width="44" height="620" rx="22" fill="#fff" />
      <path d="M402 204H730a64 64 0 0 1 64 64V470a64 64 0 0 1-64 64H520L430 610L450 534H402Z" fill="#d9f05a" />
      <circle cx="520" cy="369" r="30" fill="#0e2a20" />
      <circle cx="610" cy="369" r="30" fill="#0e2a20" />
      <circle cx="700" cy="369" r="30" fill="#0e2a20" />
      <circle cx="620" cy="780" r="62" fill={`url(#${id}ball)`} />
    </svg>
  );
}
