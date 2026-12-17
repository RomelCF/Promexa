'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import UserAvatar from './UserAvatar';
import RelationshipActions from './RelationshipActions';

type Contact = { id: string; name: string; avatar: string | null };

/** Seguidores y perfiles seguidos del usuario (personas y negocios pueden seguir a cualquiera). */
export default function BusinessConnections() {
  const { user, token } = useAuth();
  const business = user?.profileType === 'business';
  const [lists, setLists] = useState<{ followers: Contact[]; following: Contact[] }>({ followers: [], following: [] });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!token) return;
    let active = true;
    const load = async () => {
      try {
        const [followers, following] = await Promise.all(['followers', 'following'].map(async kind => {
          const response = await fetch(`/api/users/${kind}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
          if (!response.ok) throw new Error();
          return response.json();
        }));
        if (active) { setLists({ followers, following }); setError(''); }
      } catch { if (active) setError('No se pudo cargar la lista.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    const timer = setInterval(load, 10000);
    window.addEventListener('promexa:friendship-updated', load);
    return () => { active = false; clearInterval(timer); window.removeEventListener('promexa:friendship-updated', load); };
  }, [token]);
  const section = (title: string, contacts: Contact[], empty: string, note?: string) => (
    <section className="bg-white rounded-xl border border-outline-variant p-5 my-5 space-y-4">
      <h2 className="text-xl font-bold">{title} ({contacts.length})</h2>
      {note && <p className="text-sm text-outline">{note}</p>}
      {loading ? <p>Cargando...</p> : !error && contacts.length === 0 && <p>{empty}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {contacts.map(contact => <div key={contact.id} className="p-3 rounded-lg border border-outline-variant space-y-3">
          <Link href={`/perfil/${contact.id}`} className="flex items-center gap-3">
            <UserAvatar src={contact.avatar || undefined} alt={contact.name} className="w-10 h-10 rounded-full object-cover" />
            <span>{contact.name}</span>
          </Link>
          <RelationshipActions userId={contact.id} />
        </div>)}
      </div>
    </section>
  );
  return <>
    {error && <p role="alert">{error}</p>}
    {section(business ? 'Mis seguidores' : 'Tus seguidores', lists.followers, business ? 'Todavia no tienes seguidores.' : 'Todavia nadie te sigue.',
      business ? 'Puedes responderles cuando te escriban.' : undefined)}
    {section('Perfiles que sigues', lists.following, 'Todavia no sigues a nadie.',
      business ? 'Puedes seguir negocios y personas desde su perfil o el buscador.' : undefined)}
  </>;
}
