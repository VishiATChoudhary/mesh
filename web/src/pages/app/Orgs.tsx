import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AtSign, Building2, Globe, Link2, Mail, Plus } from "../../ui/icons";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { Button } from "../../ui/Button";
import { MagneticSelect, type Choice } from "../../blocks/magnet-select/MagneticSelect";
import { StepTrack } from "../../blocks/step-player/StepTrack";
import { SlideConfirm } from "../../blocks/slide-confirm/SlideConfirm";
import { CopyField, Empty, Head, PageHead, PressTwice, Select, oops, useApp } from "./bits";
import { ago, isAdmin, nameOf, type Domain, type OrgMember, type Role } from "./data";

const ROLES: Choice<Role>[] = [
  { value: "member", label: "Member", hint: "uses Mesh with the organization" },
  { value: "admin", label: "Admin", hint: "invites people, manages teams and domains" },
  { value: "owner", label: "Owner", hint: "everything an admin can, and other owners" },
];
/* a chosen image, cut to a centred square of 128 px in the browser, so only a few kilobytes are ever sent or stored */
function shrink(file: File): Promise<string> {
  return new Promise((done, fail) => {
    const no = () => fail(new Error("That file is not an image this browser can read."));
    const img = new Image(), reader = new FileReader();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement("canvas");
      c.width = c.height = 128;
      c.getContext("2d")!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 128, 128);
      const webp = c.toDataURL("image/webp", 0.86);
      done(webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/png"));
    };
    img.onerror = no;
    reader.onerror = no;
    reader.onload = () => { img.src = String(reader.result); }; /* a data: address: the page's rules allow no blob: images */
    reader.readAsDataURL(file);
  });
}

export function OrgMark({ org, size }: { org: { name: string; picture?: string | null }; size: "sm" | "lg" }) {
  if (org.picture) return <img className={`org-pic org-pic-${size}`} src={org.picture} alt="" draggable={false} />;
  return size === "lg"
    ? <span className="org-tile org-tile-lg" aria-hidden="true"><Building2 size={26} /></span>
    : <span className="org-switch-tile" aria-hidden="true">{org.name.slice(0, 1).toUpperCase()}</span>;
}

function OrgPicture({ org, admin }: { org: { id: string; name: string; picture?: string | null }; admin: boolean }) {
  const { act } = useApp();
  if (!admin) return <OrgMark org={org} size="lg" />;
  const choose = async (file?: File) => {
    if (!file) return;
    try {
      const picture = await shrink(file);
      await act(() => post("org/picture", { org: org.id, picture }), `${org.name} has a new picture.`);
    } catch (e) { oops(e); }
  };
  return (
    <span className="org-pic-edit">
      <label className="org-pic-pick" title="Change the picture">
        <OrgMark org={org} size="lg" />
        <span className="org-pic-hint">Change</span>
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label={`Picture of ${org.name}`}
          onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {org.picture && <button type="button" className="link org-pic-drop" onClick={() => act(() => post("org/picture", { org: org.id, picture: null }), "Picture removed.")}>Remove</button>}
    </span>
  );
}

const A_ROLE: Record<string, string> = { owner: "an owner", admin: "an admin", member: "a member" };

type Made = { org: string; url: string; for: string };

export function Orgs({ pick, setPick }: { pick: string | null; setPick: (id: string) => void }) {
  const { S, act } = useApp();
  const org = S.orgs.find((o) => o.id === pick) || S.orgs[0] || null;
  const [data, setData] = useState<{ id: string; members: OrgMember[]; domains: Domain[] } | null>(null);
  const [made, setMade] = useState<Made[]>([]);
  const [name, setName] = useState("");

  /* the members and domains of the organization on screen, read again whenever the rest of the page is */
  useEffect(() => {
    if (!org) { setData(null); return; }
    let live = true;
    Promise.all([
      post<{ members: OrgMember[] }>("org/members", { org: org.id }),
      isAdmin(org) ? post<{ domains: Domain[] }>("org/domains", { org: org.id }).catch(() => ({ domains: [] })) : Promise.resolve({ domains: [] as Domain[] }),
    ]).then(([m, d]) => { if (live) setData({ id: org.id, members: m.members, domains: d.domains }); }).catch(oops);
    return () => { live = false; };
  }, [org?.id, org?.role, S]);

  const create = () => {
    const n = name.trim();
    if (!n) return oops(new Error("Name the organization."));
    act(() => post<{ org: { id: string; name: string } }>("org/create", { name: n }), (r) => {
      const o = (r as { org: { id: string; name: string } }).org;
      setPick(o.id); setName("");
      return `${o.name} is ready. Invite your team below.`;
    });
  };

  const d = data && org && data.id === org.id ? data : null;
  const admin = isAdmin(org), owner = org?.role === "owner";

  return (
    <>
      <PageHead title="Organizations" lede="Your company or group on Mesh. Members share an everyone team; admins invite people and verify email domains so colleagues join on their own." />

      {S.orgs.length > 1 && (
        <div className="tabs" role="tablist" aria-label="Organization">
          {S.orgs.map((o) => (
            <button key={o.id} role="tab" type="button" aria-selected={o.id === org?.id} onClick={() => setPick(o.id)}>
              {o.id === org?.id && <motion.span layoutId="org-tab" className="tabs-pill" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
              <span>{o.name}</span>
            </button>
          ))}
        </div>
      )}

      {org ? (
        <>
          <section className="org-hero">
            <OrgPicture org={org} admin={admin} />
            <div>
              <h2 className="t-display org-name">{org.name}</h2>
              <p className="t-fine">You are {A_ROLE[org.role] || org.role}{d ? `, with ${d.members.length - 1} ${d.members.length === 2 ? "other" : "others"}` : ""}.</p>
            </div>
            {d && (
              <span className="stack stack-lg" aria-hidden="true">
                {d.members.slice(0, 7).map((m) => <span key={m.user} className="stack-item"><Orb seed={m.handle} size={34} ring={m.you} /></span>)}
                {d.members.length > 7 && <span className="stack-more">+{d.members.length - 7}</span>}
              </span>
            )}
          </section>

          <section className="block">
            <Head title="Members" note={admin ? "Change a role and it applies at once." : undefined} />
            <ul className="rows">
              {d ? d.members.map((m) => {
                const editable = admin && !m.you && (owner || m.role !== "owner");
                return (
                  <li key={m.user} className="row">
                    <Orb seed={m.handle} size={36} ring={m.you} />
                    <div className="row-main"><b>{nameOf(m)}{m.you && <span className="you">you</span>}</b><small>@{m.handle}, joined {ago(m.joined)}</small></div>
                    <div className="row-acts">
                      {editable ? (
                        <>
                          <MagneticSelect size="sm" label={`Role of @${m.handle}`} value={m.role} options={owner ? ROLES : ROLES.slice(0, 2)}
                            onChange={(role) => act(() => post("org/role", { org: org.id, user: m.user, role }), `@${m.handle} is ${A_ROLE[role]} now.`)} />
                          <PressTwice label="Remove" armed={`Remove @${m.handle}?`}
                            onConfirm={() => act(() => post("org/remove", { org: org.id, user: m.user }), `@${m.handle} is out of ${org.name}.`)} />
                        </>
                      ) : <span className="role-tag" data-role={m.role}>{m.role}</span>}
                    </div>
                  </li>
                );
              }) : <li className="row row-skel" aria-busy="true"><span /></li>}
            </ul>
          </section>

          {admin && <Invite orgId={org.id} owner={owner} made={made.filter((m) => m.org === org.id)} onMade={(m) => setMade((x) => [m, ...x])} />}

          {admin && d && <Domains orgId={org.id} orgName={org.name} domains={d.domains} />}

          <section className="block">
            <Head title={`Leave ${org.name}`} note={`Leaving ends your access to its teams, and the grants that rested on them.`} />
            <div className="leave danger-slide">
              <SlideConfirm key={org.id} label={`Slide to leave ${org.name}`} busyLabel="Leaving" doneLabel="You left"
                onConfirm={async () => {
                  const ok = await act(() => post("org/leave", { org: org.id }), `You left ${org.name}.`);
                  return ok;
                }} />
            </div>
          </section>
        </>
      ) : (
        <Empty icon={<Building2 size={20} />}>You are not in an organization yet. Create one for your team, or open an invite link a colleague sent you.</Empty>
      )}

      <section className="block">
        <Head title="New organization" note={S.domains.length ? "Start one for your company in one step, or name any other below." : undefined} />
        {S.domains.map((dom) => (
          <div key={dom} className="empty from-domain">
            <span className="empty-icon"><Globe size={18} /></span>
            <p>You signed in with an address at <b>{dom}</b>. Create its organization, and everyone who signs in with a verified <b>@{dom}</b> address joins on their own. No DNS record needed.</p>
            <Button icon={<Plus size={16} />} onClick={() => act(() => post<{ org: { id: string; name: string } }>("org/create", { domain: dom }), (r) => {
              const o = (r as { org: { id: string; name: string } }).org;
              setPick(o.id);
              return `${o.name} is ready. Colleagues at ${dom} join when they sign in.`;
            })}>Create for {dom}</Button>
          </div>
        ))}
        <form className="inline-form" onSubmit={(e) => { e.preventDefault(); create(); }}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme" aria-label="Organization name" />
          <Button type="submit" icon={<Plus size={16} />}>Create</Button>
        </form>
      </section>
    </>
  );
}

/* who an invitation is for, read the way the hub reads it */
function audience(v: string) {
  const f = v.trim().toLowerCase();
  if (!f) return { icon: <Link2 size={14} />, text: "Anyone with the link, once" };
  if (/^@[a-z0-9][a-z0-9-]{0,38}$/.test(f)) return { icon: <AtSign size={14} />, text: `Only GitHub @${f.slice(1)}` };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f)) return { icon: <Mail size={14} />, text: `Only ${f}` };
  return { icon: null, text: "Write an email address or a @githubhandle" };
}

function Invite({ orgId, owner, made, onMade }: { orgId: string; owner: boolean; made: Made[]; onMade: (m: Made) => void }) {
  const { S, act } = useApp();
  const [who, setWho] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [team, setTeam] = useState("");
  const teams = S.teams.filter((t) => t.org === orgId && !t.everyone);
  const a = audience(who);
  const make = () => act(() => post<{ invite: { url: string; mailed?: boolean } }>("org/invite", { org: orgId, role, ...(team ? { team } : {}), ...(who.trim() ? { for: who.trim() } : {}) }), (r) => {
    const inv = (r as { invite: { url: string; mailed?: boolean } }).invite;
    const to = who.trim();
    onMade({ org: orgId, url: inv.url, for: to });
    setWho("");
    if (inv.mailed) return `Invite emailed to ${to}.`;
    if (inv.mailed === false) return `Invite ready, but no email went out to ${to}. Copy the link and send it.`;
    return "Invite link ready. Copy it and send it.";
  });
  return (
    <section className="block">
      <Head title="Invite people" note="Invite an email address and Mesh emails them. Leave it empty for a link to send yourself. Invites last 7 days." />
      <form className="composer" onSubmit={(e) => { e.preventDefault(); make(); }}>
        <label className="field field-grow">
          <span>Who</span>
          <input className="input" value={who} onChange={(e) => setWho(e.target.value)} placeholder="name@company.com or @github, or leave empty" />
          <span className="field-hint">{a.icon}{a.text}</span>
        </label>
        <div className="field"><span>As</span>
          <MagneticSelect label="Role for the invitation" value={role} onChange={setRole} options={owner ? ROLES : ROLES.slice(0, 2)} />
        </div>
        {teams.length > 0 && (
          <label className="field"><span>Also on</span>
            <Select value={team} onChange={(e) => setTeam(e.target.value)}>
              <option value="">no extra team</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </label>
        )}
        <div className="field"><span aria-hidden="true">&nbsp;</span><Button type="submit" icon={<Link2 size={16} />}>Create invite link</Button></div>
      </form>
      <AnimatePresence initial={false}>
        {made.map((m) => (
          <motion.div key={m.url} className="ticket" initial={{ opacity: 0, y: -8, height: 0 }} animate={{ opacity: 1, y: 0, height: "auto" }} exit={{ opacity: 0 }}>
            <div className="ticket-in">
              <p className="t-fine">{m.for ? `For ${m.for} only.` : "Anyone with this link can join, once."} It lasts 7 days.</p>
              <CopyField value={m.url} label="invite link" />
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </section>
  );
}

function Domains({ orgId, orgName, domains }: { orgId: string; orgName: string; domains: Domain[] }) {
  const { act } = useApp();
  const [add, setAdd] = useState("");
  const [checking, setChecking] = useState<string | null>(null);
  const verify = async (domain: string) => {
    setChecking(domain);
    await act(() => post("org/domain/verify", { org: orgId, domain }), `${domain} is verified.`);
    setChecking(null);
  };
  return (
    <section className="block">
      <Head title="Email domains" note={`People who sign in with a verified email at one of these join ${orgName} on their own.`} />
      {domains.length ? (
        <ul className="domains">
          {domains.map((x) => (
            <li key={x.domain} className="domain" data-verified={x.verified || undefined}>
              <div className="domain-top">
                <span className="org-tile" aria-hidden="true"><Globe size={17} /></span>
                <b className="domain-name">{x.domain}</b>
                <StepTrack label={`Verification of ${x.domain}`} steps={["Added", "Publish TXT record", "Verified"]} at={x.verified ? 2 : 1} busy={checking === x.domain} />
                <div className="row-acts">
                  {!x.verified && <Button onClick={() => verify(x.domain)} disabled={checking === x.domain}>{checking === x.domain ? "Checking DNS" : "Verify"}</Button>}
                  <PressTwice label="Remove" armed={`Remove ${x.domain}?`} onConfirm={() => act(() => post("org/domain/remove", { org: orgId, domain: x.domain }), `${x.domain} removed.`)} />
                </div>
              </div>
              {!x.verified && (
                <div className="domain-txt">
                  <p className="t-fine">You have no verified address at <b>{x.domain}</b>, so prove it is yours: add a TXT record there with this value, then verify. DNS can take a few minutes.</p>
                  <CopyField value={x.txt} label={`TXT record for ${x.domain}`} />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <Empty icon={<Globe size={20} />}>No domain yet. Add your company's, and colleagues with a verified email there join without an invite. The domain of your own sign-in address needs no proof.</Empty>}
      <form className="inline-form" onSubmit={(e) => {
        e.preventDefault();
        const domain = add.trim();
        if (!domain) return oops(new Error("Write a domain, like company.com."));
        act(() => post<{ verified: boolean }>("org/domain/add", { org: orgId, domain }), (r) => { setAdd(""); return (r as { verified: boolean }).verified ? `${domain} is verified: you have an address there.` : "Added. Now publish the TXT record and verify."; });
      }}>
        <input className="input" value={add} onChange={(e) => setAdd(e.target.value)} placeholder="company.com" aria-label="Domain" />
        <Button type="submit" variant="secondary" icon={<Plus size={16} />}>Add domain</Button>
      </form>
    </section>
  );
}

