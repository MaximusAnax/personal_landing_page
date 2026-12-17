// Personal photos. `portrait` sits in the About section; `tiles` fly out with the milestones
// at the bottom of the home page. Captions are short labels, not sentences.
module.exports = {
  // The portrait has one job: show my face clearly, even small. Daylight, face to the camera, nothing covering the eyes.
  // abdoul.jpg is a 4:5 head-and-shoulders crop of a studio portrait. `position` is the CSS object-position used inside the About frame.
  portrait: { src: "/assets/img/abdoul.jpg", alt: "Abdoul smiling at the camera", width: 880, height: 1100, position: "50% 50%" },
  tiles: [
    { src: "/assets/img/skydive.jpg", alt: "Abdoul mid tandem skydive, pointing at the camera", caption: "Skydiving" },
    { src: "/assets/img/matcha.jpg", alt: "Abdoul smiling up at the camera, holding an iced matcha", caption: "Matcha run" },
    { src: "/assets/img/portrait.jpg", alt: "Abdoul holding a baby goat", caption: "Met a goat" },
  ],
};
