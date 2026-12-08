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
