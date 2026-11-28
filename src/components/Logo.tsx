import { cx } from './ui';

export function Logo({ className }: { className?: string }) {
  return (
    <img
      src="/icon-192.png"
      alt=""
      aria-hidden="true"
      className={cx('size-8 rounded-[22%] object-cover shadow-xs select-none', className)}
    />
  );
}
