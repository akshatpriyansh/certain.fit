import akshatThen from "@/assets/akshat-then.jpg";
import akshatNow from "@/assets/akshat-transformation-after.webp";
import mobileThen from "@/assets/mobile/akshat-then.webp";
import mobileNow from "@/assets/mobile/akshat-transformation-after.webp";
import SitePhoto from "@/components/SitePhoto";
import "./TransformationPhotos.css";

interface TransformationPhotosProps {
  beforeCaption?: string;
  afterCaption?: string;
}

const TransformationPhotos = ({
  beforeCaption = "Me, on my 27th birthday.",
  afterCaption = "Me, a little further along.",
}: TransformationPhotosProps) => (
  <div className="founder-photo-pair" data-reveal="">
    <figure className="founder-photo">
      <SitePhoto
        src={akshatThen}
        mobileSrc={mobileThen}
        alt="Akshat on his 27th birthday, before his transformation"
        width="900"
        height="1200"
      />
      <figcaption>{beforeCaption}</figcaption>
    </figure>
    <aside className="founder-milestone" aria-label="My weight-loss transformation">
      <strong>~40 kg</strong>
      <span>lost</span>
      <svg className="founder-milestone-arrow" viewBox="0 0 40 14" aria-hidden="true">
        <path
          d="M2 7h34m-6-5 6 5-6 5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </aside>
    <figure className="founder-photo">
      <SitePhoto
        src={akshatNow}
        mobileSrc={mobileNow}
        alt="Akshat in a black vest after his transformation"
        width="1200"
        height="1600"
      />
      <figcaption>{afterCaption}</figcaption>
    </figure>
  </div>
);

export default TransformationPhotos;
