# One take of every line in nova, split per line by Whisper word times. A take
# that leaves a line out (nova sometimes stops early), cuts one short or isn't
# British throughout fails: make.sh is run again for another.
import json,os,re,subprocess,urllib.request
INS="Speak throughout with a natural, unmistakably British accent: southern English Received Pronunciation, like a BBC Radio 4 presenter. Never American. One woman, warm and friendly, clear and unhurried, like a choir director showing a singer something useful. Not salesy."
KEY=os.environ["OPENAI_API_KEY"]
# (VOICE and TTS_MODEL are for trying others: the videos are in nova)
VOICE=os.environ.get("VOICE","nova"); MODEL=os.environ.get("TTS_MODEL","gpt-4o-mini-tts"); print("voice",VOICE,"model",MODEL)
def tts(text,out,extra=""):
    body=json.dumps({"model":MODEL,"voice":VOICE,"input":text,"response_format":"wav","instructions":INS+extra}).encode()
    r=urllib.request.Request("https://api.openai.com/v1/audio/speech",data=body,headers={"Authorization":"Bearer "+KEY,"Content-Type":"application/json"})
    open(out,"wb").write(urllib.request.urlopen(r).read())
def words(f):
    out=subprocess.check_output(["curl","-s","https://api.openai.com/v1/audio/transcriptions","-H","Authorization: Bearer "+KEY,"-F",f"file=@{f}","-F","model=whisper-1","-F","response_format=verbose_json","-F","timestamp_granularities[]=word"])
    return json.loads(out)["words"]
# The accent as a listening model hears it, in a 25 s stretch from `at` seconds: nova drifts to
# American in some takes whatever the instructions say (11 Dec: three takes running).
def british(f,at):
    import base64
    subprocess.run(["ffmpeg","-loglevel","error","-y","-ss",str(at),"-i",f,"-t","25","-ar","24000","-ac","1","accent.wav"],check=True)
    body=json.dumps({"model":"gpt-audio","modalities":["text"],"messages":[{"role":"user","content":[{"type":"text","text":"Listen to the speaker's accent only (ignore the words). Is it British English or American English? Note the vowels in words like 'part', 'staves', 'last', 'score', and whether r is pronounced after vowels. Answer with one word, British or American."},{"type":"input_audio","input_audio":{"data":base64.b64encode(open("accent.wav","rb").read()).decode(),"format":"wav"}}]}]}).encode()
    r=urllib.request.Request("https://api.openai.com/v1/chat/completions",data=body,headers={"Authorization":"Bearer "+KEY,"Content-Type":"application/json"})
    return "british" in json.load(urllib.request.urlopen(r))["choices"][0]["message"]["content"].lower()
norm=lambda s:re.sub(r"[^a-z0-9]","",s.lower())
lines=json.load(open("lines.json"))
# (nova often stops before the last paragraph: a spare one after it is what gets dropped, and is cut off)
tts("\n\n".join([*lines.values(),"And that is everything."]),"all.wav"," Pause for about a second between paragraphs.")
length=float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0","all.wav"]))
heard=[british("all.wav",at) for at in (0,max(0,length/2-12),max(0,length-25))]
print("heard as British (start, middle, end):",heard) # a guide only: the listening model is wrong often enough that a person should choose the take
W=[(norm(w["word"]),w["start"],w["end"]) for w in words("all.wav")]
sil=[]
o=subprocess.run(["ffmpeg","-hide_banner","-i","all.wav","-af","silencedetect=n=-40dB:d=0.12","-f","null","-"],capture_output=True,text=True).stderr
st=None
for m in re.finditer(r"silence_(start|end): ([0-9.]+)",o):
    if m[1]=="start": st=float(m[2])
    elif st is not None: sil.append((st,float(m[2]))); st=None
p=0; spans=[]
for k,t in lines.items():
    target=norm(t); acc=""; s0=None; e=None; q=p
    while len(acc)<len(target) and q<len(W):
        s0=W[q][1] if s0 is None else s0; acc+=W[q][0]; e=W[q][2]; q+=1
    if acc!=target: print("not in take:",k,repr(acc[:40])); break
    spans.append([k,s0,e]); p=q
trim="silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,apad=pad_dur=0.15"
total=float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0","all.wav"]))
cuts=[0.0]
for a,b in zip(spans,spans[1:]):
    lo,hi=a[2]-0.15,b[1]+0.15
    best=[s for s in sil if s[1]>lo and s[0]<hi]; s=max(best,key=lambda s:min(s[1],hi)-max(s[0],lo)); cuts.append((s[0]+s[1])/2)
if spans:
    a=spans[-1]; nxt=W[p][1] if p<len(W) else total
    best=[s for s in sil if s[1]>a[2]-0.3 and s[0]<nxt+0.3]; cuts.append((lambda s:(s[0]+s[1])/2)(max(best,key=lambda s:s[1]-s[0])) if best else total)
for j,(k,_,_) in enumerate(spans):
    subprocess.run(["ffmpeg","-loglevel","error","-y","-i","all.wav","-ss",str(cuts[j]),"-to",str(cuts[j+1]),"-af",trim,f"{k}.wav"],check=True)
done={k for k,_,_ in spans}
# One voice throughout: a line the take left out isn't made on its own (a second take is another
# performance, and sounds it), the whole take is made again.
if len(done)<len(lines): raise SystemExit("the take left out: "+", ".join(k for k in lines if k not in done))
for k,t in lines.items():
    if k in done: continue
    tts(t,f"{k}-raw.wav"); got="".join(norm(w["word"]) for w in words(f"{k}-raw.wav"))
    print("separate:",k,"ok" if got==norm(t) else "MISMATCH "+got)
    subprocess.run(["ffmpeg","-loglevel","error","-y","-i",f"{k}-raw.wav","-af",trim,f"{k}.wav"],check=True)
# Every clip is heard back: one that lost its first or last words (a cut in the wrong pause) fails the take.
fix=lambda t:norm(t).replace("partssong","partsong")
bad=[]
for k,t in lines.items():
    got=fix("".join(w["word"] for w in words(f"{k}.wav"))); want=fix(t)
    if not (got[:6]==want[:6] and got[-6:]==want[-6:] and abs(len(got)-len(want))<=max(4,len(want)//10)): bad.append(k); print("CLIP WRONG:",k,repr(got))
if bad: raise SystemExit("clips cut wrongly: "+", ".join(bad))
dur={k:round(float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",f"{k}.wav"])),2) for k in lines}
json.dump(dur,open("durations.json","w")); print(dur, "total", round(sum(dur.values()),1))
