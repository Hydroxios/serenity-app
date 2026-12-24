export const defaults = { phrase: false, length: 24, count: 10, special: true, exclude: '', separator: '-' }
export type Options = typeof defaults

const words = `abeille abri acajou accord acier affiche aigle aile air album algue amande ambre ami ancre angle animal arbre arche argent armoire ardoise arene aube auberge automne avion azur
bagage baleine bambou banane barque bassin bateau baie belle berceau bijou blanc bleu bois bol bonbon bord boule boussole bouton branche brise bronze brume bulle bureau bus
cacao cactus cadre calme canal canard cannelle cape carte cascade cave cerise chaise chat chene cheval chien ciel citron cle cloche coeur colline comete corde corail couronne coton crabe cristal cuivre cygne
danse dauphin desert diamant dimanche disque domino dragon dune eau eclair ecole ecume elephant encre epice etoile ete
fable feuille fil flamme fleur flute foret fourmi fraise fruit fusee galet gare jardin glace globe goutte grain grenade grenouille gris grotte guitare
harpe herbe hiver horizon huile ile iris ivoire jade jasmin jaune joie jour journal jupe kayak kiwi lac laine lampe lavande lettre lievre lion livre lune lumiere lutin lys
maison mangue marin matin mauve menthe mer miel miroir mois monde montagne montre mousse moulin musique
neige nid noir noix note nuage nuit ocean oiseau olive ombre orange orage ours outil page pain palmier papier parfum parc parole pas pastel patte pays peche perle phare pierre plume pluie poire poisson pomme pont porte prairie prune puzzle
quai quartz plumeau radar raisin rayon renard reve riz robe roche rose roue rouge route ruban ruche rue sable saison salade sapin satin savon sel silence sirene soie soleil son source sourire spirale sport sucre
table tasse terre tigre toile tomate train tulipe tunnel vague vallee velo vent verre vert vie ville violet voile voyage wagon zeste
abricot acteur agence aiguille alouette amiral ananas astronaute atelier aurore bague ballon basilic boutique boxe brique broche cahier caramel carnaval chemin cinema cirque coquille costume craie cuisine disqueur echiquier erable espace etoile filon framboise geant girafe glaise grange hibou horloge image indien jonc lentille libellule livreur luge lynx manteau marche masque melon metal meuble mur nature navire nectar octobre opera orchidee panda panier papillon paysan peluche piano pinceau piste plateau poche poule poumon reine rhume riviere robot salade salut sardine semaine serrure signal singe sommet souris statue tapis tigresse tortue tour valise vase veste vigne village vitre voiture zebre`.split(/\s+/)

// Rejection sampling gives each character or word the same probability.
function pick(pool: string[]) {
  const size = pool.length
  const limit = 2 ** 32 - (2 ** 32 % size)
  let value: number
  do { value = crypto.getRandomValues(new Uint32Array(1))[0] } while (value >= limit)
  return pool[value % size]
}

export function generate(options: Options) {
  const { phrase, count, length, special, exclude, separator } = options
  const allowed = (text: string) => !Array.from(text).some(char => exclude.includes(char))
  if (phrase) {
    const pool = Array.from(new Set(words.filter(allowed)))
    if (!Number.isInteger(count) || count < 8 || count > 16 || pool.length < 128) {
      throw new Error('Choisissez 8 à 16 mots et réduisez les exclusions.')
    }
    if (!allowed(separator)) throw new Error('Le séparateur est exclu.')
    return Array.from({ length: count }, () => pick(pool)).join(separator)
  }
  const symbols = '!@#$%&*+-_=?'
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const pool = Array.from(alphabet + (special ? symbols : '')).filter(allowed)
  if (!Number.isInteger(length) || length < 12 || length > 128 || pool.length < 32 ||
    (special && !pool.some(char => symbols.includes(char)))) {
    throw new Error('Choisissez 12 à 128 caractères et réduisez les exclusions.')
  }
  let password: string
  do {
    password = Array.from({ length }, () => pick(pool)).join('')
  } while (special && !Array.from(password).some(char => symbols.includes(char)))
  return password
}
