import Image from 'next/image';

const sizes = { sm: 'h-8 w-8', md: 'h-10 w-10', lg: 'h-14 w-14' };

// The supplied artwork has transparent margins; frame it without changing the original PNG.
export default function BrandLogo({ size = 'md', priority = false }: { size?: keyof typeof sizes; priority?: boolean }) {
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${sizes[size]}`}>
    <Image src="/brand/promexa-logo-1.png" alt="" width={96} height={96}
      className="h-full w-full scale-[1.3] object-contain" priority={priority} />
  </span>;
}
