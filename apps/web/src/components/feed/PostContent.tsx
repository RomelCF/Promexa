// Mismos caracteres que al guardar los tags de una publicación (#café, #ñandú).
const HASHTAG = /(#[a-zA-Z0-9_áéíóúÁÉÍÓÚñÑ]+)/g;

/** Texto de una publicación con los hashtags en azul, en su lugar dentro de la frase. */
export function PostContent({ text, className }: { text: string; className: string }) {
  // split con grupo de captura: los hashtags quedan en las posiciones impares.
  return (
    <p className={className}>
      {text.split(HASHTAG).map((part, i) => (i % 2 ? <span key={i} className="text-primary font-medium">{part}</span> : part))}
    </p>
  );
}
