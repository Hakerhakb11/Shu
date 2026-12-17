import { useState } from 'react';

interface UserAvatarProps {
  name?: string | null;
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-7 w-7 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-20 w-20 text-2xl',
};

function getInitials(name?: string | null): string {
  const cleaned = name?.trim();
  if (!cleaned) return 'Ш';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${Array.from(words[0])[0] ?? ''}${Array.from(words[1])[0] ?? ''}`.toUpperCase();
  }
  return Array.from(words[0])[0]?.toUpperCase() || 'Ш';
}

export function UserAvatar({ name, avatarUrl, size = 'md' }: UserAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const sizeClass = SIZE_CLASSES[size];

  if (avatarUrl && avatarUrl !== failedSrc) {
    return (
      <img
        src={avatarUrl}
        alt={name || 'Аватар пользователя'}
        onError={() => setFailedSrc(avatarUrl)}
        className={`${sizeClass} shrink-0 rounded-full border border-line object-cover bg-field`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${sizeClass} inline-flex shrink-0 items-center justify-center rounded-full border border-line bg-brand-soft font-bold text-brand select-none`}
    >
      {getInitials(name)}
    </span>
  );
}
