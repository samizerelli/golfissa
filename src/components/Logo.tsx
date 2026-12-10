import { cx } from './ui';

/** Icône carrée officielle GolFissa (fond vert profond #034835, balle 3D, F bicolore et Fissa… Fissa…). */
export function Logo({ className }: { className?: string }) {
  return (
    <img
      src="/icon-192.png"
      alt=""
      aria-hidden="true"
      width={192}
      height={192}
      className={cx('size-8 rounded-[22%] object-cover shadow-xs select-none', className)}
    />
  );
}

const PILL_IMG: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-[26px] w-auto',
  md: 'h-[32px] w-auto',
  lg: 'h-[40px] w-auto',
};

const SEAMLESS_IMG: Record<'sm' | 'md' | 'lg' | 'hero', string> = {
  sm: 'h-[30px] w-auto',
  md: 'h-[38px] w-auto',
  lg: 'h-[50px] w-auto',
  hero: 'h-auto w-[238px] max-w-[78vw] sm:w-[376px]',
};

/**
 * Logo horizontal officiel GolFissa (proportions strictement préservées 534×180) :
 * - `pill` (défaut) : cartouche vert profond `#034835` pour en-têtes clairs (site, mobile, destinations, invitations).
 * - `seamless` : visuel détouré posé sans bordure sur fond vert profond `#034835` (Intro, Invitation).
 */
export function BrandLogo({
  variant = 'pill',
  size = 'md',
  className,
  alt = 'GolFissa',
}: {
  variant?: 'pill' | 'seamless';
  size?: 'sm' | 'md' | 'lg' | 'hero';
  className?: string;
  alt?: string;
}) {
  if (variant === 'seamless') {
    return (
      <img
        src="/logo-golfissa-mark.png"
        alt={alt}
        width={534}
        height={180}
        decoding="async"
        className={cx('block shrink-0 object-contain select-none', SEAMLESS_IMG[size], className)}
      />
    );
  }
  const pillSize = size === 'hero' ? 'lg' : size;
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-xl bg-[#034835] shadow-xs ring-1 ring-black/10 select-none dark:ring-white/15',
        pillSize === 'sm' ? 'px-2.5 py-1' : pillSize === 'md' ? 'px-3 py-1.5' : 'px-4 py-2',
        className,
      )}
    >
      <img
        src="/logo-golfissa-mark.png"
        alt={alt}
        width={534}
        height={180}
        decoding="async"
        className={cx('block object-contain', PILL_IMG[pillSize])}
      />
    </span>
  );
}
