import type { ComponentPropsWithoutRef } from "react";

type SitePhotoProps = ComponentPropsWithoutRef<"img"> & {
  src: string;
  mobileSrc: string;
  alt: string;
};

const SitePhoto = ({ mobileSrc, alt, ...image }: SitePhotoProps) => (
  <picture>
    <source media="(max-width: 680px)" srcSet={mobileSrc} />
    <img {...image} alt={alt} />
  </picture>
);

export default SitePhoto;
