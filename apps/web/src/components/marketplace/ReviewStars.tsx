'use client';

type ReviewStarsProps = {
  rating: number;
  sizeClass?: string;
};

export function ReviewStars({ rating, sizeClass = 'text-lg' }: ReviewStarsProps) {
  return (
    <span className="inline-flex items-center" aria-label={`${rating.toFixed(1)} de 5 estrellas`}>
      {Array.from({ length: 5 }, (_, index) => {
        const fill = Math.max(0, Math.min(1, rating - index));
        return (
          <span key={index} className={`relative inline-block leading-none ${sizeClass}`} aria-hidden="true">
            <span className="material-symbols-outlined text-slate-300">star</span>
            <span className="absolute inset-y-0 left-0 overflow-hidden text-amber-400" style={{ width: `${fill * 100}%` }}>
              <span className="material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 1" }}>star</span>
            </span>
          </span>
        );
      })}
    </span>
  );
}

type ReviewRatingPickerProps = {
  rating: number;
  onChange: (rating: number) => void;
};

export function ReviewRatingPicker({ rating, onChange }: ReviewRatingPickerProps) {
  return (
    <div className="flex items-center" role="group" aria-label="Calificación de 0.5 a 5 estrellas">
      {Array.from({ length: 5 }, (_, index) => {
        const fill = Math.max(0, Math.min(1, rating - index));
        const halfRating = index + 0.5;
        const fullRating = index + 1;
        return (
          <span key={index} className="relative inline-block text-3xl leading-none">
            <span className="material-symbols-outlined text-slate-300" aria-hidden="true">star</span>
            <span className="absolute inset-y-0 left-0 overflow-hidden text-amber-400 pointer-events-none" style={{ width: `${fill * 100}%` }}>
              <span className="material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 1" }} aria-hidden="true">star</span>
            </span>
            <button
              type="button"
              onClick={() => onChange(halfRating)}
              aria-label={`${halfRating} estrellas`}
              aria-pressed={rating === halfRating}
              className="absolute inset-y-0 left-0 w-1/2 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => onChange(fullRating)}
              aria-label={`${fullRating} estrellas`}
              aria-pressed={rating === fullRating}
              className="absolute inset-y-0 right-0 w-1/2 cursor-pointer"
            />
          </span>
        );
      })}
      <span className="ml-2 text-sm text-on-surface-variant">{rating.toFixed(1)}</span>
    </div>
  );
}
