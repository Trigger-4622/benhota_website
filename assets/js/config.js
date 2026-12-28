// Site settings. This file is public: never put a password, token or key here.
window.BH_CONFIG = {
	// Home Assistant address. People sign in there with their own account.
	hassUrl: 'https://home.benhota.xyz',
	printerDashboard: '/3d-printer/p2s',

	// Optional: your radmon.org user name, to show a link to the public station page.
	radmonUser: '',

	// Same limits as the Geiger alert in Home Assistant (µSv/h).
	radiation: { elevated: 0.3, high: 1.0 },

	// Weather shown until someone chooses their own location.
	weather: { lat: 32.08, lon: 34.78, name: 'Tel Aviv' }
};
