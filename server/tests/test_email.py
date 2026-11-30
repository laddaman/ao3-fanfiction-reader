from app.email_webhook import ao3_work_ids, extract_text

RAW = b"""Received: by mx.example\r
From: Archive of Our Own <do-not-reply@archiveofourown.org>\r
Subject: [AO3] someone posted Chapter 8 of The Long Way Home\r
MIME-Version: 1.0\r
Content-Type: text/html; charset=UTF-8\r
Content-Transfer-Encoding: quoted-printable\r
\r
<p>someone posted a new chapter of <a href=3D"https://archiveofourown.org/wo=\r
rks/123456/chapters/999">The Long Way Home</a> (2,100 words)</p>\r
<p><a href=3D"https://archiveofourown.org/works/123456">Read</a></p>\r
"""


def test_raw_mime_quoted_printable():
    assert ao3_work_ids(extract_text(RAW, "message/rfc822")) == ["123456"]


def test_json_provider():
    body = b'{"From": "x", "HtmlBody": "<a href=\\"https://archiveofourown.org/works/77/chapters/1\\">"}'
    assert ao3_work_ids(extract_text(body, "application/json")) == ["77"]


def test_form_provider():
    body = b"sender=x&body-plain=New+chapter%3A+https%3A%2F%2Farchiveofourown.org%2Fworks%2F55"
    assert ao3_work_ids(extract_text(body, "application/x-www-form-urlencoded")) == ["55"]
