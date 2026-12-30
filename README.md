# Dry Run

A small site for practising timed, one-way video interviews. Recordings stay in the browser that made them. Nothing is uploaded. Not affiliated with any interview platform.

## Change the questions

Edit the Google Sheet linked in `config.js`. It must be shared as "Anyone with the link can view". Changes show up when the page is reloaded.

`questions.csv` is a backup copy, used only if the sheet can't be reached on a first visit.

Columns: `school, program, question, type, prep_seconds, response_seconds, category`

- `type` is `video` or `written`. Written questions have no prep time.
- Leave `program` blank if a question applies to every program at that school.
- `category` is used by the Real format option to pick UofT questions: `Personal` or `Problem-solving`. The mix for each school is in `config.js`.
- Times can be `90`, `1:30` or `2 min`.

## Run it on your own computer

    python3 -m http.server 8000

Then open http://localhost:8000 in Chrome.
