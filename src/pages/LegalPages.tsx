import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BackLink } from '../components/BackLink';
import { useI18n } from '../i18n';
import { useSeo } from '../lib/seo';

function Page({
  title,
  description,
  canonicalPath,
  hideDefaultLangNotice = false,
  children,
}: {
  title: string;
  description: string;
  canonicalPath: string;
  hideDefaultLangNotice?: boolean;
  children: ReactNode;
}) {
  const { t, lang } = useI18n();
  useSeo({ title: `${title} | GolFissa`, description, canonicalPath });
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pt-[var(--gf-safe-top)]">
      <div className="mx-auto w-[calc(100%-1.5rem)] max-w-2xl pt-2">
        <BackLink />
      </div>
      <article className="glass glass-rounded mx-auto mb-4 w-[calc(100%-1.5rem)] max-w-2xl space-y-4 p-5 pb-8 leading-relaxed sm:p-8 [&_h2]:mt-6 [&_h2]:text-xl [&_h2]:font-semibold [&_a]:underline [&_li]:ml-5 [&_li]:list-disc">
        <h1 className="text-[28px] leading-tight">{title}</h1>
        {lang !== 'fr' && !hideDefaultLangNotice && (
          <p lang={lang === 'de' || lang === 'nl' || lang === 'es' ? lang : 'en'} className="frost rounded-[20px] p-3 text-sm">
            {lang === 'de'
              ? 'Diese Seite wird auf Französisch bereitgestellt, was die maßgebliche Fassung ist. Kurz gesagt: Ihr Standort wird nur verwendet, um Golfplätze in Ihrer Nähe zu finden; er wird weder gespeichert noch mit Ihnen verknüpft. Favoriten bleiben auf Ihrem Gerät.'
              : lang === 'nl'
                ? 'Deze pagina is in het Frans opgesteld, de gezaghebbende versie. Kort gezegd: je locatie wordt alleen gebruikt om golfbanen in de buurt te vinden; deze wordt nooit opgeslagen of aan jou gekoppeld. Favorieten blijven op je apparaat.'
                : lang === 'es'
                  ? 'Esta página se presenta en francés, que es la versión oficial. En resumen: tu ubicación solo se usa para encontrar campos cercanos; nunca se guarda ni se vincula contigo. Tus favoritos permanecen en tu dispositivo.'
                  : 'This page is provided in French, which is the authoritative version. In short: your location is used only to find nearby golf courses; it is never stored or linked to you. Favourites stay on your device.'}
          </p>
        )}
        {children}
      </article>
      <footer className="mx-auto mb-10 w-[calc(100%-1.5rem)] max-w-2xl text-center text-xs font-medium text-muted">
        {t('footer.copyright')}
      </footer>
    </div>
  );
}

export function LegalPage() {
  return (
    <Page
      title="Mentions légales"
      description="Éditeur, hébergement et sources de données ouvertes de GolFissa."
      canonicalPath="/mentions-legales"
    >
      <h2>Éditeur du site</h2>
      <p>
        Sami Zerelli
        <br />
        3b avenue de Chamonix, 1207 Genève, Suisse
        <br />
        E-mail : <a href="mailto:contact@golfissa.com">contact@golfissa.com</a> — ou le formulaire de la page{' '}
        <Link to="/aide">Aide et contact</Link>.
        <br />
        Responsable de la publication : Sami Zerelli.
      </p>
      <h2>Hébergement</h2>
      <p>
        Netlify, Inc. —{' '}
        <a href="https://www.netlify.com" target="_blank" rel="noopener noreferrer">
          www.netlify.com
        </a>
        . Base de données : Netlify Database.
      </p>
      <h2>Sources des données</h2>
      <ul>
        <li>
          Golfs, adresses et horaires : © contributeurs{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
            OpenStreetMap
          </a>
          , données sous licence ODbL.
        </li>
        <li>Fonds de carte : © OpenStreetMap. Recherche de lieux : Photon (Komoot) et Nominatim.</li>
        <li>Temps de trajet : OSRM (projet Open Source Routing Machine) ou OpenRouteService.</li>
        <li>Taux de change : taux de référence de la Banque centrale européenne via Frankfurter.</li>
        <li>Photos : Wikimedia Commons lorsque disponibles, sous leurs licences respectives.</li>
      </ul>
      <h2>Exactitude des informations</h2>
      <p>
        Les tarifs et horaires sont fournis à titre indicatif. Ils proviennent de sources ouvertes ou d’une saisie manuelle et
        peuvent être incomplets ou obsolètes. Aucune information manquante n’est inventée : elle est alors signalée « Non
        communiqué ». Confirmez toujours les tarifs, horaires et disponibilités directement auprès du golf avant de vous déplacer.
      </p>
      <p>
        Les golfs marqués « Démo » / « Données de démonstration » sont fictifs et servent uniquement à présenter l’application.
      </p>
      <h2>Avis des visiteurs</h2>
      <p>
        Les avis sont publiés sous la responsabilité de leurs auteurs. L’éditeur peut supprimer tout avis illicite, injurieux ou
        hors sujet.
      </p>
    </Page>
  );
}

export function TermsPage() {
  return (
    <Page
      title="Conditions d’utilisation"
      description="Conditions générales d’utilisation du site et des applications GolFissa."
      canonicalPath="/conditions"
    >
      <p className="text-sm text-muted">En vigueur au 21 octobre 2026. Elles s’appliquent au site www.golfissa.com et aux apps GolFissa (iPhone et Android).</p>
      <h2>Le service</h2>
      <p>
        GolFissa aide à trouver des golfs, à comparer leurs tarifs publics et à organiser des parties entre amis. La réservation se
        fait toujours sur le site du golf ou d’une plateforme de réservation : GolFissa ne vend rien et n’encaisse aucun paiement.
        Les tarifs, horaires et disponibilités sont indicatifs ; confirmez-les auprès du golf.
      </p>
      <h2>Votre compte</h2>
      <p>
        Le compte est gratuit et personnel. Vous êtes responsable de ce que vous publiez avec lui. Vous pouvez supprimer votre
        compte et télécharger vos données à tout moment depuis Profil › Mes données.
      </p>
      <h2>Contenus publiés : tolérance zéro</h2>
      <p>
        Prénom, photo de profil, avis sur les golfs et messages d’invitation doivent rester respectueux. Sont interdits : insultes,
        propos haineux ou discriminatoires, harcèlement, menaces, contenus sexuels, violents ou illégaux, publicité et spam,
        usurpation d’identité. Aucun abus n’est toléré.
      </p>
      <ul>
        <li>Un filtre automatique refuse les termes injurieux les plus courants.</li>
        <li>
          Chaque avis, joueur ou invitation peut être signalé (bouton « Signaler »). Les signalements sont examinés sous 24 heures :
          le contenu est retiré et son auteur exclu s’il enfreint ces règles. Un avis signalé par plusieurs personnes est masqué en
          attendant cet examen.
        </li>
        <li>Vous pouvez bloquer un joueur : il ne peut plus vous demander en ami ni vous inviter, et vous ne vous voyez plus dans la recherche.</li>
      </ul>
      <h2>Responsabilité</h2>
      <p>
        GolFissa s’efforce de fournir des informations exactes mais ne garantit ni les prix, ni les horaires, ni les disponibilités
        publiés par les golfs et les plateformes. Les partenaires de réservation appliquent leurs propres conditions.
      </p>
      <h2>Contact</h2>
      <p>
        Pour toute question ou réclamation : <a href="mailto:contact@golfissa.com">contact@golfissa.com</a> ou la page{' '}
        <Link to="/aide">Aide et contact</Link>. Données personnelles :
        voir la <Link to="/confidentialite">politique de confidentialité</Link>.
      </p>
    </Page>
  );
}

export function PrivacyPage() {
  const { lang } = useI18n();
  const localizedOutboundSummary: Record<
    'en' | 'es' | 'de' | 'nl',
    { title: string; updated: string; bullets: string[]; footnote: string }
  > = {
    en: {
      title: 'Privacy & outbound click counting (English summary)',
      updated: 'Updated on 10 December 2026 — applies to www.golfissa.com and the GolFissa iOS & Android apps.',
      bullets: [
        'Your exact location is never stored or shared.',
        'Outbound clicks (/go/…) to clubs and booking platforms are counted on our own server to measure traffic and filter out bots, rapid duplicates (< 30 min on the same offer) and abnormal click bursts.',
        'Daily fingerprint only: we do NOT store any raw session or device identifier, user account ID or IP address in outbound click logs. Instead, our server computes a daily HMAC-SHA256 fingerprint using a random server-side salt rotated every day (UTC) and permanently deleted after that day — making tracking across days impossible.',
        'Detailed outbound click logs are automatically deleted after 90 days. No third-party ad trackers, no data sales, and no affiliate tracking parameters unless a partner agreement exists.',
      ],
      footnote: 'The full French text below is the authoritative legal version.',
    },
    es: {
      title: 'Privacidad y conteo de clics salientes (resumen en español)',
      updated: 'Actualizado el 10 de diciembre de 2026 — aplicable a www.golfissa.com y a las apps GolFissa (iPhone y Android).',
      bullets: [
        'Tu ubicación exacta nunca se guarda ni se comparte.',
        'Los clics salientes (/go/…) hacia clubes y plataformas de reserva se cuentan en nuestro propio servidor para medir el tráfico y descartar bots, duplicados rápidos (< 30 min en la misma oferta) y ráfagas anómalas.',
        'Huella diaria únicamente: NO guardamos ningún identificador bruto de sesión o dispositivo, ningún identificador de cuenta ni ninguna dirección IP en el registro de clics salientes. El servidor calcula una huella criptográfica diaria HMAC-SHA256 con una sal aleatoria renovada cada día (UTC) y eliminada al finalizar el día — sin ningún seguimiento a lo largo del tiempo.',
        'Los registros detallados de clics salientes se eliminan automáticamente a los 90 días. Sin rastreadores publicitarios de terceros, sin venta de datos y sin parámetros de afiliación salvo acuerdo con un socio.',
      ],
      footnote: 'El texto completo en francés a continuación es la versión legal oficial.',
    },
    de: {
      title: 'Datenschutz & Zählung ausgehender Klicks (Zusammenfassung auf Deutsch)',
      updated: 'Aktualisiert am 10. Dezember 2026 — gültig für www.golfissa.com sowie die GolFissa-Apps (iPhone und Android).',
      bullets: [
        'Ihr genauer Standort wird weder gespeichert noch weitergegeben.',
        'Ausgehende Klicks (/go/…) zu Golfclubs und Buchungsplattformen werden auf unserem eigenen Server gezählt, um vermittelten Traffic verlässlich zu messen und Bots, schnelle Mehrfachklicks (< 30 Min. auf dasselbe Angebot) sowie ungewöhnliche Klickraten herauszufiltern.',
        'Nur Tages-Fingerabdruck: In den Protokollen ausgehender Klicks werden weder rohe Sitzungs- oder Geräte-IDs noch Konto-IDs oder IP-Adressen gespeichert. Stattdessen berechnet unser Server einen täglichen HMAC-SHA256-Fingerabdruck mit einem zufälligen serverseitigen Salt, der jeden Tag (UTC) erneuert und danach dauerhaft gelöscht wird — eine Verfolgung über Tage hinweg ist technisch ausgeschlossen.',
        'Detaillierte Klick-Einträge werden nach 90 Tagen automatisch gelöscht. Keine Drittanbieter-Werbetracker, kein Datenverkauf und keine Affiliate-Parameter ohne Partnervereinbarung.',
      ],
      footnote: 'Die nachfolgende vollständige französische Fassung ist rechtlich maßgeblich.',
    },
    nl: {
      title: 'Privacy & telling van uitgaande kliks (Nederlandse samenvatting)',
      updated: 'Bijgewerkt op 10 december 2026 — van toepassing op www.golfissa.com en de GolFissa-apps (iPhone en Android).',
      bullets: [
        'Je exacte locatie wordt nooit opgeslagen of gedeeld.',
        'Uitgaande kliks (/go/…) naar golfclubs en boekingsplatforms worden op onze eigen server geteld om het doorgestuurde verkeer betrouwbaar te meten en bots, snelle dubbele kliks (< 30 min op hetzelfde aanbod) en abnormale kliksnelheden te filteren.',
        'Alleen een dagafdruk: we slaan GEEN ruwe sessie- of apparaat-ID, geen account-ID en geen IP-adres op in het logboek voor uitgaande kliks. In plaats daarvan berekent onze server een dagelijkse HMAC-SHA256-afdruk met een willekeurige serversleutel (salt) die elke dag (UTC) wordt vernieuwd en daarna definitief wordt verwijderd — zonder enige tracking over meerdere dagen.',
        'Gedetailleerde klikregels worden na 90 dagen automatisch verwijderd. Geen advertentietrackers van derden, geen verkoop van gegevens en geen affiliate-parameters zonder partnerovereenkomst.',
      ],
      footnote: 'De volledige Franse tekst hieronder is de gezaghebbende juridische versie.',
    },
  };
  const loc = lang === 'en' || lang === 'es' || lang === 'de' || lang === 'nl' ? localizedOutboundSummary[lang] : null;
  return (
    <Page
      title="Politique de confidentialité"
      description="Comment GolFissa protège vos données personnelles, votre géolocalisation et vos préférences."
      canonicalPath="/confidentialite"
      hideDefaultLangNotice
    >
      {loc && (
        <section lang={lang} className="frost space-y-2 rounded-[20px] p-4 text-sm">
          <h2 className="!mt-0 !text-base font-semibold">{loc.title}</h2>
          <p className="text-xs text-muted">{loc.updated}</p>
          <ul className="space-y-1.5">
            {loc.bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p className="text-xs text-muted">{loc.footnote}</p>
        </section>
      )}
      <p className="text-sm text-muted">Mise à jour le 10 décembre 2026. S’applique au site www.golfissa.com et aux apps GolFissa (iPhone et Android).</p>
      <h2>En résumé</h2>
      <ul>
        <li>
          <strong>Votre position géographique n’est ni enregistrée ni partagée.</strong>
        </li>
        <li>Aucune publicité, aucun pistage, aucun outil tiers : seulement une mesure d’audience anonyme, hébergée chez nous.</li>
        <li>Sans compte, rien ne vous identifie : favoris et préférences restent sur votre appareil.</li>
        <li>Avec un compte, nous gardons seulement ce qu’il faut pour vos amis et vos parties ; vous pouvez tout télécharger ou tout supprimer à tout moment.</li>
      </ul>

      <h2>Géolocalisation</h2>
      <p>
        Pour trouver les golfs proches, le site (ou l’app) vous demande votre accord. La position sert uniquement pendant votre
        visite, en mémoire. Elle n’est jamais écrite sur disque, ni sur notre serveur, ni dans des journaux.
      </p>
      <p>Pour interroger les services cartographiques, notre serveur :</p>
      <ul>
        <li>
          envoie à OpenStreetMap (Overpass / Nominatim) uniquement le centre d’une <strong>maille d’environ 11 km</strong>, et
          non votre position exacte ;
        </li>
        <li>
          envoie à Nominatim une position <strong>arrondie à environ 1 km</strong>, uniquement pour afficher le nom de la
          ville où vous vous trouvez ;
        </li>
        <li>
          envoie au service d’itinéraire (OSRM ou OpenRouteService) une position <strong>arrondie à environ 1 km</strong>{' '}
          pour calculer les temps de trajet ;
        </li>
        <li>
          conserve en cache 24 heures les résultats par zone (liste des golfs, temps de trajet), sans aucun lien avec vous : ni
          adresse IP, ni identifiant, ni horodatage de votre visite.
        </li>
      </ul>
      <p>
        Ces requêtes sont faites par notre serveur : votre adresse IP n’est pas transmise à ces services. En revanche, le fond de
        carte est chargé directement depuis les serveurs de tuiles d’OpenStreetMap, qui voient donc votre adresse IP et la zone
        affichée (comme pour toute carte en ligne).
      </p>
      <h2>Position approximative (repli)</h2>
      <p>
        Si la géolocalisation échoue, vous pouvez choisir « Position approximative ». Notre serveur demande alors au service
        ipwho.is (ou GeoJS en secours) la ville correspondant à votre adresse IP. Le résultat n’est ni mis en cache ni enregistré.
      </p>
      <h2>Recherche de lieux et disponibilités</h2>
      <p>
        Le texte tapé dans la recherche est transmis, via notre serveur, au service Photon (Komoot). Pour afficher les départs
        libres, notre serveur interroge le moteur de réservation de certains golfs avec la date choisie seulement. Rien de tout
        cela n’est associé à votre identité.
      </p>

      <h2>Mesure d’audience anonyme</h2>
      <p>
        Pour savoir quelles fonctions servent et améliorer GolFissa, le site et l’app comptent les visites et les actions
        principales (pages ouvertes, recherches y compris sans résultat, ouverture du comparateur de tarifs, golfs consultés,
        clics sur Réserver, Itinéraire ou Appeler, favoris, invitations partagées). Cette mesure est faite par notre propre
        serveur, sans aucun outil tiers ni publicité, dans le cadre de l’exemption de consentement CNIL, et elle est{' '}
        <strong>anonyme</strong> :
      </p>
      <ul>
        <li>
          elle n’est jamais reliée à votre compte ni à votre identité ; seul un indicateur anonyme « connecté oui / non » est
          enregistré pour distinguer l’usage sans compte de l’usage connecté, sans aucun identifiant de compte ;
        </li>
        <li>
          à l’ouverture d’une visite uniquement, la source d’arrivée peut être notée (paramètres de campagne <code>utm_*</code>{' '}
          et nom de domaine externe d’origine uniquement — jamais l’adresse complète ni le contenu d’une recherche externe) ;
        </li>
        <li>
          aucune adresse IP, aucune empreinte d’appareil (<em>fingerprinting</em>) et aucune coordonnée GPS ne sont
          enregistrées ; seule la zone approximative déduite de la connexion (pays, région, ville) est gardée, ainsi que le nom
          du lieu recherché (par ex. « Marbella ») ;
        </li>
        <li>
          un identifiant aléatoire est gardé sur votre appareil pour compter les visites sans double compte ; il ne contient
          aucune information sur vous et vous pouvez l’effacer en vidant les données du site ;
        </li>
        <li>
          les données sont purgées automatiquement au bout de 13 mois au plus et ne sont jamais vendues ni partagées à des fins
          publicitaires ou de pistage inter-apps.
        </li>
      </ul>

      <h2>Redirections sortantes et réservations</h2>
      <p>
        La réservation et le paiement se font toujours sur le site du golf ou de la plateforme choisie : GolFissa ne vend rien
        et n’encaisse aucun paiement. Les liens sortants vers un club, son moteur de réservation, ses tarifs officiels ou une
        plateforme passent par une redirection GolFissa (<code>/go/…</code>) afin de mesurer le trafic envoyé de manière fiable
        (clics bruts, clics valides et golfeurs uniques par jour) et d’écarter les robots et clics anormaux (doublons en moins
        de 30 minutes sur une même offre, cadences automatisées).
      </p>
      <p>
        Pour ce comptage, GolFissa n’enregistre <strong>ni adresse IP, ni identifiant de compte, ni identifiant brut de session
        ou d’appareil</strong> dans le journal des clics sortants : notre serveur calcule uniquement une{' '}
        <strong>empreinte cryptographique du jour (HMAC-SHA256)</strong> à l’aide d’un sel aléatoire généré côté serveur,
        renouvelé chaque jour (UTC) et <strong>détruit dès le lendemain</strong>. Ce mécanisme permet de filtrer les doublons
        et de compter les golfeurs uniques sur la journée sans <strong>aucun suivi dans le temps</strong> d’un jour sur l’autre.
        Le journal enregistre par ailleurs le golf, le partenaire ou canal, la plateforme (web, iPhone, Android), l’indicateur
        anonyme « connecté oui / non », la zone approximative (pays/région/ville, sans IP) et le prix affiché — sans aucun
        paramètre d’affiliation tant qu’aucun accord partenaire n’existe. Les lignes détaillées des clics sortants sont purgées
        automatiquement au bout de <strong>90 jours</strong>, et chaque sel journalier est supprimé à l’issue de la journée.
      </p>
      <p>
        En complément, quand vous touchez « Réserver », GolFissa note localement votre tentative (golf, canal, date, heure,
        nombre de joueurs et prix estimé) puis vous demande au retour si la réservation a abouti, afin de vous proposer
        d’inviter vos amis. Si vous êtes connecté, cet historique déclaratif est lié à votre compte, inclus dans le
        téléchargement de vos données et effacé avec le compte.
      </p>

      <h2>Compte GolFissa (facultatif)</h2>
      <p>Si vous créez un compte, nous enregistrons :</p>
      <ul>
        <li>votre e-mail, votre prénom, votre mot de passe sous forme hachée (jamais en clair), et si vous le souhaitez une photo et votre index ;</li>
        <li>vos amis et demandes d’ami, les parties que vous organisez ou auxquelles vous répondez, vos notifications ;</li>
        <li>la date de votre dernière connexion, pour la sécurité du compte ;</li>
        <li>l’e-mail des personnes de vos contacts que vous choisissez d’inviter : il sert seulement à les prévenir dans l’app si
          elles ont déjà un compte GolFissa. Votre carnet d’adresses, lui, est lu uniquement sur votre appareil et n’est jamais copié.</li>
      </ul>
      <p>
        Ces données servent uniquement au fonctionnement du service (amis, invitations, rappels, et un e-mail quelques heures après
        une partie pour noter le golf en un clic). Votre prénom et votre photo sont
        visibles par vos amis et par les joueurs qui vous recherchent ; votre e-mail n’est jamais montré. Elles sont conservées
        jusqu’à la suppression du compte, qui efface tout immédiatement.
      </p>
      <h2>Connexion via Apple ou Google</h2>
      <p>
        Avec « Se connecter avec Apple » (sur iPhone), Apple nous transmet un identifiant propre à GolFissa, votre e-mail
        (éventuellement une adresse relais Apple que vous pouvez désactiver) et, la première fois, votre prénom. Lorsque ce service
        est configuré, la suppression du compte révoque aussi l’accès auprès d’Apple. Avec « Continuer avec Google » (sur le site,
        iPhone et Android via le navigateur système), nous demandons exclusivement les autorisations minimales (<code>openid</code>,{' '}
        <code>email</code>, <code>profile</code>) : Google nous transmet uniquement votre identifiant Google, votre e-mail vérifié
        et votre prénom/photo de profil.
      </p>
      <h2>Notifications sur mobile (iPhone et Android)</h2>
      <p>
        Si vous les activez, l’app enregistre l’identifiant de notification de votre appareil fourni par Apple (APNs sur iPhone) ou
        Google (Firebase Cloud Messaging sur Android). Il sert uniquement à vous prévenir des invitations, des réponses, des
        annulations et de la veille d’une partie. Il est supprimé à la déconnexion, à la suppression du compte, ou quand Apple ou
        Firebase le déclare invalide. Le contenu des notifications transite par le service de notifications d’Apple ou de Google.
      </p>
      <h2>Avis, signalements et blocages</h2>
      <p>
        Un avis publie le pseudo, la note et le commentaire saisis ; aucune adresse IP n’est conservée. Quand vous signalez un
        contenu, nous enregistrons le motif, votre éventuelle précision et, si vous êtes connecté, votre compte, pour traiter le
        signalement. La liste des joueurs que vous bloquez est enregistrée avec votre compte et supprimée avec lui.
      </p>
      <h2>Stockage sur votre appareil</h2>
      <p>
        Le site enregistre dans votre navigateur (<em>localStorage</em>) vos favoris, la langue, la devise, le thème et
        l’identifiant aléatoire de la mesure d’audience décrit plus haut. Sur le
        site, la connexion utilise un cookie de session strictement nécessaire. Dans les apps mobiles, la connexion est gardée dans
        le stockage chiffré du système (trousseau sécurisé d’iOS ou Keystore Android).
      </p>

      <h2>Hébergement et sous-traitants</h2>
      <ul>
        <li>Netlify, Inc. (hébergement du site, du serveur et de la base de données).</li>
        <li>Apple (notifications sur iPhone, « Se connecter avec Apple »), seulement si vous utilisez ces fonctions.</li>
        <li>Google / Firebase (notifications sur Android, « Continuer avec Google »), seulement si vous utilisez ces fonctions.</li>
        <li>Infomaniak (Suisse), pour l’envoi des e-mails (connexion, invitations, notation après une partie).</li>
        <li>Google (Places), interrogé par notre serveur pour compléter la fiche des golfs (note, horaires, site, téléphone), sans aucune
          donnée vous concernant.</li>
        <li>Services cartographiques cités plus haut, sans donnée vous identifiant.</li>
      </ul>
      <p>Aucune donnée n’est vendue ni utilisée à des fins publicitaires.</p>

      <h2>Vos droits</h2>
      <p>
        Conformément au RGPD et à la loi suisse sur la protection des données, vous disposez d’un droit d’accès, de rectification,
        d’effacement et de portabilité. Depuis Profil › Mes données, vous pouvez télécharger toutes vos données ou supprimer votre
        compte, sans nous écrire. Pour toute autre demande : écrivez à <a href="mailto:contact@golfissa.com">contact@golfissa.com</a> (responsable du
        traitement : Sami Zerelli, 3b avenue de Chamonix, 1207 Genève, Suisse) ou utilisez le formulaire de la page{' '}
        <Link to="/aide">Aide et contact</Link>.
        Vous pouvez aussi saisir l’autorité de protection des données de votre pays (CNIL en France, PFPDT en Suisse).
      </p>
    </Page>
  );
}
