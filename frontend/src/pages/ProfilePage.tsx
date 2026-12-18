import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Check, Copy, Save, Trash2, User as UserIcon } from 'lucide-react';
import { ApiError } from '../api/client';
import { UserAvatar } from '../components/UserAvatar';
import { useAuth } from '../context/AuthContext';

async function resizeAvatarFile(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
    throw new Error('Поддерживаются только PNG, JPEG, WebP или GIF');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Файл слишком большой (максимум 8 МБ)');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      element.src = objectUrl;
    });

    const targetSize = 160;
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Браузер не поддерживает обработку изображения');
    }

    const side = Math.min(img.width, img.height);
    const sx = Math.max(0, (img.width - side) / 2);
    const sy = Math.max(0, (img.height - side) / 2);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function ProfilePage() {
  const { user, updateProfile } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (user?.displayName) {
      setDisplayName((prev) => prev || user.displayName || '');
    }
    if (user?.avatarUrl !== undefined) {
      setAvatarUrl((prev) => prev || user.avatarUrl || '');
    }
  }, [user?.displayName, user?.avatarUrl]);

  const handleCopyId = async () => {
    if (!user?.publicId) return;
    try {
      await navigator.clipboard.writeText(user.publicId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Игнорируем отказ доступа к буферу обмена
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccess(null);
    setUploading(true);
    try {
      const dataUrl = await resizeAvatarFile(file);
      setAvatarUrl(dataUrl);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Не удалось загрузить фото');
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const trimmedName = displayName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      setError('Имя на сайте должно содержать от 2 до 100 символов');
      return;
    }

    setSaving(true);
    try {
      const updated = await updateProfile({
        displayName: trimmedName,
        avatarUrl: avatarUrl.trim() ? avatarUrl.trim() : null,
      });
      setDisplayName(updated.displayName);
      setAvatarUrl(updated.avatarUrl ?? '');
      setSuccess('Профиль сохранён');
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Не удалось сохранить профиль');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="stack-lg">
      <div className="page-header">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <UserIcon className="h-5 w-5" />
          </span>
          <h1>Профиль</h1>
        </div>
      </div>

      <div className="card mx-auto w-full max-w-2xl space-y-6 p-6 sm:p-8">
        <div className="flex flex-wrap items-center gap-5 border-b border-line pb-6">
          <UserAvatar
            name={displayName || user?.displayName || user?.email}
            avatarUrl={avatarUrl || null}
            size="lg"
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            <h2 className="m-0 truncate text-xl font-bold text-ink">
              {displayName.trim() || user?.displayName || 'Читатель'}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-field px-2.5 py-1 font-mono font-semibold text-ink">
                {user?.publicId ?? 'id-…'}
              </span>
              {user?.publicId && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleCopyId}
                >
                  {copiedId ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Скопировано
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Скопировать ID
                    </>
                  )}
                </button>
              )}
            </div>
            {user?.email && <p className="m-0 text-sm text-muted">{user.email}</p>}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="profile-display-name" className="block text-sm font-semibold text-ink">
              Имя на сайте
            </label>
            <input
              id="profile-display-name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Например, Анна Книголюб"
            />
            <p className="m-0 text-xs text-muted">
              Это имя видят покупатели и продавцы в объявлениях и чатах.
            </p>
          </div>

          <div className="space-y-2.5">
            <label htmlFor="profile-avatar-url" className="block text-sm font-semibold text-ink">
              Аватар
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleFileChange}
                className="sr-only"
                id="profile-avatar-file"
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Camera className="h-4 w-4" />
                {uploading ? 'Обработка…' : 'Загрузить фото'}
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  className="btn btn-danger-outline btn-sm"
                  onClick={() => {
                    setAvatarUrl('');
                    setSuccess(null);
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Удалить аватар
                </button>
              )}
            </div>
            <input
              id="profile-avatar-url"
              type="text"
              value={avatarUrl.startsWith('data:') ? '' : avatarUrl}
              onChange={(event) => setAvatarUrl(event.target.value)}
              placeholder={
                avatarUrl.startsWith('data:')
                  ? 'Загружено фото с устройства (или вставьте новую https:// ссылку)'
                  : 'https://example.com/avatar.jpg'
              }
            />
          </div>

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}
          {success && (
            <div className="alert alert-success" role="status">
              {success}
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary min-h-11"
            disabled={saving || uploading}
          >
            <Save className="h-4 w-4" />
            {saving ? 'Сохранение…' : 'Сохранить профиль'}
          </button>
        </form>
      </div>
    </section>
  );
}
