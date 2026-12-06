import { buttonClasses } from "@kolekto/ui";
import { Mail, MessageCircle, Phone } from "lucide-react";
import { formatPhone, mailtoHref, telHref, whatsappHref } from "../lib/community-contact.ts";

/**
 * A community's public contact details as links (20261207100000): email
 * (mailto:), phone (tel:) and WhatsApp (wa.me). Read live from the community
 * record by the page that renders this — never copied onto a collection.
 * Renders nothing for a detail that is missing or malformed.
 */
export function CommunityContactLinks({
  email,
  phoneE164,
  whatsappE164,
  communityName,
  size = "sm",
}: {
  email: string | null;
  phoneE164: string | null;
  whatsappE164: string | null;
  communityName: string;
  size?: "sm" | "md";
}) {
  const mail = mailtoHref(email);
  const tel = telHref(phoneE164);
  const chat = whatsappHref(whatsappE164);
  if (!mail && !tel && !chat) return null;
  const link = `${buttonClasses({ variant: "secondary", size })} max-w-full`;

  return (
    <ul className="flex flex-wrap gap-2" aria-label={`Contact ${communityName}`}>
      {mail && (
        <li className="max-w-full">
          <a href={mail} className={link}>
            <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{email!.trim()}</span>
          </a>
        </li>
      )}
      {tel && (
        <li>
          <a href={tel} className={link} aria-label={`Call ${formatPhone(phoneE164!)}`}>
            <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {formatPhone(phoneE164!)}
          </a>
        </li>
      )}
      {chat && (
        <li>
          <a href={chat} target="_blank" rel="noopener noreferrer" className={link} aria-label={`WhatsApp ${formatPhone(whatsappE164!)} (opens WhatsApp)`}>
            <MessageCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            WhatsApp
          </a>
        </li>
      )}
    </ul>
  );
}
