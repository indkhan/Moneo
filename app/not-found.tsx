import Link from "next/link";
import { primaryButton } from "@/components/form-styles";
import { MessagePage } from "@/components/ui/message-page";

export default function NotFound() {
  return <MessagePage title="Nothing here" actions={<Link href="/?home=1" className={primaryButton}>Go to Today</Link>}>The link is old, or this was removed.</MessagePage>;
}
