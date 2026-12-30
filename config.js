// To load questions live from a Google Sheet, paste its normal link between the quotes.
// The sheet must be shared as "Anyone with the link can view".
// If the sheet can't be reached, questions.csv in this folder is used instead.
export const SHEET_URL = 'https://docs.google.com/spreadsheets/d/1UWiCmRBC-mVu-uT0EREZAJ9erZ6go8stGvmJLUWOj70/edit?gid=1207469872';

// The question mix each school really uses, in order. School names must match the sheet.
// "category" and "response" (seconds) pick questions by those columns. Leave them out to allow any.
// Prep and answer times always come from the sheet.
export const FORMATS = {
  'University of Toronto': {
    about: '3 video questions: two personal, then one problem-solving.',
    slots: [
      { type: 'video', category: 'Personal', response: 120 },
      { type: 'video', category: 'Personal', response: 180 },
      { type: 'video', category: 'Problem-solving' },
    ],
  },
  'McMaster University': {
    about: '3 video questions, then one written.',
    slots: [{ type: 'video' }, { type: 'video' }, { type: 'video' }, { type: 'written' }],
  },
  'University of Waterloo': {
    about: '1 video question.',
    slots: [{ type: 'video' }],
  },
};
