export const originalDescription =
  "Doral Location Cavaillon, votre agence de location de véhicules dans le Vaucluse. Située au 730 avenue d'Avignon, nous proposons des voitures de tourisme, utilitaires, fourgons, camions de déménagement, camions frigorifiques, minibus 9 places et camions porte-voiture. Location courte ou longue durée pour particuliers et professionnels. Notre équipe vous accueille du lundi au vendredi de 8h à 18h avec un accompagnement personnalisé. Déménagement, livraison dans le Luberon ou déplacement professionnel : contactez l’agence pour choisir votre véhicule et vérifier sa disponibilité. Parking client gratuit. Également spécialiste de la vente de véhicules neufs et d'occasion à Cavaillon.";
export const updatedDescription =
  "Doral Location Cavaillon, votre agence de location de véhicules dans le Vaucluse. Située au 730 Rte d’Avignon, nous proposons des voitures de tourisme, utilitaires, fourgons, camions de déménagement, camions frigorifiques, minibus 9 places et camions porte-voiture. Location courte ou longue durée pour particuliers et professionnels. Notre équipe vous accueille du lundi au vendredi de 8 h à 12 h et de 14 h à 18 h avec un accompagnement personnalisé. Déménagement, livraison dans le Luberon ou déplacement professionnel : contactez l’agence pour choisir votre véhicule et vérifier sa disponibilité. Parking client gratuit. Également spécialiste de la vente de véhicules neufs et d'occasion à Cavaillon.";
const comparisonExample = {
  title: "P0 · Fiche Google Cavaillon",
  summary: "Fiche relue via l’API Google. Proposition privée à valider.",
  source: `root = Layout([comparison])
comparison = Comparison(["Champ","Avant","Après"], ${JSON.stringify([
    ["Adresse", "730 Avenue d’Avignon, 84300 Cavaillon", "730 Rte d’Avignon, 84300 Cavaillon"],
    ["Horaires réguliers", "Lun–ven 8 h–12 h et 14 h–18 h", "Lun–ven 8 h–12 h et 14 h–18 h"],
    ["Description", originalDescription, updatedDescription],
  ])})`,
};
export const longChartLabel = "Impressions dans la recherche Google sur ordinateur";
export const interactiveExamples = [
  comparisonExample,
  {
    title: "Validation de la fiche",
    summary: "Choisir la suite pour la fiche de Cavaillon.",
    source:
      'root = Form([Selection("decision", "Valider les corrections ?", ["Valider", "À revoir"]), Input("note", "Note")])',
  },
  {
    title: "Visibilité sur Google",
    summary: "Impressions de la fiche de Cavaillon du 30 octobre au 28 novembre.",
    source: `root = BarChart(${JSON.stringify([
      { label: "Impressions dans la recherche Google sur mobile", value: 169 },
      { label: longChartLabel, value: 56 },
      { label: "Impressions dans Google Maps sur mobile", value: 85 },
      { label: "Impressions dans Google Maps sur ordinateur", value: 55 },
    ])}, "Impressions sur 30 jours")`,
  },
];

export const thingsLocalChoices = [
  {
    id: "today",
    label: "Aujourd’hui",
    description:
      "Ajouter la file progressive et les groupes repliables du Mac. L’iPhone a déjà le regroupement et le réordonnancement.",
  },
  {
    id: "week",
    label: "Cette semaine",
    description:
      "Depuis l’accueil, ajouter le tri des tâches dans chaque objectif, le groupe Terminées et la reprise d’un objectif du lundi précédent.",
  },
  {
    id: "sequence",
    label: "Séquence",
    description:
      "Ajouter un accès depuis l’accueil pour lire et réordonner les projets, phases et tâches de TO DO.",
  },
  {
    id: "projects",
    label: "Fiches projet et TO DO",
    description:
      "Ajouter le choix de l’emoji dans la fiche projet, les tâches terminées en groupe repliable et « Planifié » au bas de TO DO.",
  },
  {
    id: "focus",
    label: "Focus",
    description: "Afficher la prochaine tâche et la note rapide depuis Aujourd’hui.",
  },
  {
    id: "calendar",
    label: "Calendrier",
    description:
      "Ajouter un écran d’agenda. Les événements sont déjà visibles dans Aujourd’hui et À venir.",
  },
  {
    id: "coach",
    label: "Coach, routines et Emails",
    description: "Ajouter leurs accès et leurs parcours de préparation et de tri sur iPhone.",
  },
  {
    id: "para",
    label: "🧠 Projets",
    description:
      "Ajouter un accès aux fichiers PARA depuis l’accueil, avec les fichiers accessibles depuis l’iPhone.",
  },
];

export const thingsLocalInteractiveExample = {
  title: "Things Local sur iPhone",
  summary: "Choisir les fonctionnalités Mac à ajouter à la mise à jour iPhone.",
  source: `root = Layout([Text("Widget demandé · Ouvrir la note rapide depuis l’écran verrouillé."), Form([MultiSelection("features", "À ajouter sur iPhone", ${JSON.stringify(thingsLocalChoices)})])])`,
};

export const scheduledPosts = [
  [
    "Avignon · 14 décembre à 10:00",
    "Les marchés de Noël et foires gourmandes approchent en Provence. Bouchers, poissonniers et traiteurs d’Avignon, équipez-vous d’un camion frigorifique conforme aux normes ATP pour vos livraisons de fin d’année. Dès 59€/jour.\nhttps://doral-location.com/location-de-camions-frigorifiques/location-de-camion-frigorifique-a-avignon/",
    "Vous cherchez un utilitaire à Avignon pour une livraison ou pour transporter du matériel ? Comparez les formats disponibles à la location et préparez vos dates.\nhttps://doral-location.com/location-de-vehicule-utilitaire/location-de-vehicule-utilitaire-a-avignon/",
  ],
  [
    "Bagnols-sur-Cèze · 14 décembre à 12:00",
    "Quelle assurance pour votre location de véhicule à Bagnols-sur-Cèze ? Responsabilité civile et dommages inclus, options de rachat de franchise disponibles. Notre équipe vous conseille selon votre trajet et votre budget.\nhttps://doral-location.com/agences/bagnols-sur-ceze/",
    "Besoin d’un utilitaire à Bagnols-sur-Cèze ? Consultez les formats proposés et préparez votre retrait à l’agence, 731 Route d’Avignon.\nhttps://doral-location.com/location-de-vehicule-utilitaire/location-de-vehicule-utilitaire-a-bagnols-sur-ceze/",
  ],
];

export const scheduledPostsExample = {
  title: "Posts Google du 14 décembre",
  summary: "Comparer les textes et liens des deux créneaux déjà programmés.",
  source: `root = Layout([Comparison(["Créneau","Déjà programmé","Proposé"], ${JSON.stringify(scheduledPosts)})])`,
};

export const interactiveFieldsAndChartExample = {
  title: "Suivi de la semaine",
  summary: "Saisir les objectifs et comparer les réservations.",
  source: `root = Layout([Form([Input("monday", "Lundi"), Input("tuesday", "Mardi"), Input("wednesday", "Mercredi"), Input("thursday", "Jeudi")]), BarChart([{label:"Lundi",value:12},{label:"Mardi",value:18},{label:"Mercredi",value:8},{label:"Jeudi",value:15},{label:"Vendredi",value:26},{label:"Samedi",value:20}],"Réservations")])`,
};
