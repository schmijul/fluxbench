// Fixed launcher for two trusted programs inside the existing local jail.
#include <algorithm>
#include <cerrno>
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <fcntl.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

namespace {
constexpr int wireFd=3;
pid_t launch(int here,int other,const char* path,const char* role,bool custom) {
    const pid_t pid=fork();
    if(pid!=0)return pid;
    close(other);
    if(dup2(STDERR_FILENO,STDOUT_FILENO)<0)_exit(126);
    close(STDIN_FILENO);
    if(here==wireFd){
        if(fcntl(here,F_SETFD,0)<0)_exit(126);
    }else{
        if(dup2(here,wireFd)<0)_exit(126);
        close(here);
    }
    if(setenv("FLUXBENCH_PAIR_ROLE",role,1)!=0)_exit(126);
    if(custom){execl(path,path,static_cast<char*>(nullptr));_exit(127);}
    char const* args[32]={path,"--args","type=soapy,driver=fluxbench,serial=FLUXBENCH-VIRTUAL-1",
        "--type","short","--rate","1000000","--freq","915000000","--spb","256",
        "--file",role[0]=='r'?"/run/rx.sc16":"/input/ettus-input.sc16"};
    if(role[0]=='r'){
        args[13]="--nsamps";args[14]="0";args[15]="--setup";args[16]="0";args[17]="--skip-lo";args[18]="--duration";args[19]="1";
    }
    execv(path,const_cast<char* const*>(args));
    _exit(127);
}

pid_t reap(pid_t pid,int& status) {
    pid_t result;
    do {result=waitpid(pid,&status,0);} while(result<0 && errno==EINTR);
    return result;
}
void stop(pid_t pid) {
    if(pid<=0)return;
    kill(pid,SIGKILL);
    int status=0;
    reap(pid,status);
}
bool report(const char* role,int status) {
    if(WIFEXITED(status) && WEXITSTATUS(status)==0)return true;
    if(WIFEXITED(status))std::fprintf(stderr,"%s exited %d\n",role,WEXITSTATUS(status));
    else if(WIFSIGNALED(status))std::fprintf(stderr,"%s terminated by signal %d\n",role,WTERMSIG(status));
    else std::fprintf(stderr,"%s failed\n",role);
    return false;
}
}


bool transfer(int fd, void* data, size_t size, bool writing) {
    auto* p=static_cast<char*>(data);
    while(size){
        const auto n=writing?write(fd,p,size):read(fd,p,size);
        if(n<0 && errno==EINTR)continue;
        if(n<=0)return false;
        p+=n;size-=static_cast<size_t>(n);
    }
    return true;
}
int main(int argc,char** argv) {
    const bool custom=argc==2 && std::strcmp(argv[1],"local-pair")==0;
    if(argc!=1 && !custom)return 2;
    const bool window=custom && std::getenv("FLUXBENCH_RX_WINDOW");
    int fromTx[2], toRx[2];
    if(socketpair(AF_UNIX,SOCK_SEQPACKET|SOCK_CLOEXEC,0,fromTx)<0 ||
       socketpair(AF_UNIX,SOCK_SEQPACKET|SOCK_CLOEXEC,0,toRx)<0)return 2;
    if(shutdown(fromTx[0],SHUT_WR)<0 || shutdown(fromTx[1],SHUT_RD)<0 ||
       shutdown(toRx[0],SHUT_WR)<0 || shutdown(toRx[1],SHUT_RD)<0)return 2;
    // Both unrelated endpoints retain close-on-exec.
    const auto tx=launch(fromTx[1],fromTx[0],custom?"/run/tx-client":"/flux-runtime/sysroot/usr/libexec/uhd/examples/tx_samples_from_file","tx",custom);
    pid_t rx=-1;
    close(fromTx[1]);
    bool ok=tx>0, rxClosed=false;
    unsigned char b[9+8192];
    size_t pairs=0;
    while(ok){
        const auto n=recv(fromTx[0],b,sizeof(b),MSG_TRUNC);
        if(n<0 && errno==EINTR)continue;
        if(n==0)break;
        if(n<0 || n>static_cast<ssize_t>(sizeof(b))){ok=false;break;}
        const size_t prefix=custom && pairs==0 && n>9 && n%4==1 && b[0]==1 ? 9 : 0;
        const auto payload=static_cast<size_t>(n)-prefix;
        if(payload%4){ok=false;break;}
        const auto count=payload/4;
        pairs+=count;
        if(pairs>2048){
            std::fputs("Workbench TX is limited to 2,048 I/Q pairs per run.\n",stderr);
            ok=false;break;
        }
        for(size_t offset=0;ok && offset<count;){
            const auto part=std::min<size_t>(256,count-offset);
            const auto length=4*part;
            auto* chunk=b+prefix+4*offset;
            unsigned char h[2]={static_cast<unsigned char>(part),static_cast<unsigned char>(part>>8)};
            if(!transfer(1,h,sizeof(h),true) || !transfer(1,chunk,length,true) ||
               !transfer(0,h,sizeof(h),false)){ok=false;break;}
            const size_t result=h[0]+256u*h[1];
            if(result){
                if(result!=part || !transfer(0,chunk,length,false)){ok=false;break;}
                if(!rxClosed){
                    const auto size=length+(offset==0?prefix:0);
                    const auto sent=send(toRx[1],offset==0?b:chunk,size,MSG_NOSIGNAL);
                    if(sent!=static_cast<ssize_t>(size)){
                        if(window && sent<0 && (errno==EPIPE || errno==ECONNRESET))rxClosed=true;
                        else{ok=false;break;}
                    }
                }
            }
            if(rx<0){
                rx=launch(toRx[0],toRx[1],custom?"/run/rx-client":"/flux-runtime/sysroot/usr/libexec/uhd/examples/rx_samples_to_file","rx",custom);
                close(toRx[0]);
                if(rx<0){ok=false;break;}
            }
            offset+=part;
        }
    }
    close(fromTx[0]);close(toRx[1]);
    if(!ok || !pairs || (!custom && pairs!=2048)){stop(rx);stop(tx);return 2;}
    int status=0;
    ok=reap(tx,status)==tx && report("TX",status);
    if(reap(rx,status)!=rx || !report("RX",status) || !ok)return 2;
    // The independent receiver writes its own output. Read it only after both clients finish.
    const int fd=open("/run/rx.sc16",O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
    if(fd<0)return 2;
    unsigned char captured[8193];
    size_t size=0;
    while(size<sizeof(captured)){
        const auto n=read(fd,captured+size,sizeof(captured)-size);
        if(n<0 && errno==EINTR)continue;
        if(n<0)return 2;
        if(!n)break;
        size+=static_cast<size_t>(n);
    }
    close(fd);
    if(size>8192 || size%4)return 2;
    unsigned char marker[2]={0,0};
    unsigned char received[2]={static_cast<unsigned char>(size/4),static_cast<unsigned char>(size/1024)};
    return transfer(1,marker,sizeof(marker),true) &&
        transfer(1,received,sizeof(received),true) && transfer(1,captured,size,true)?0:2;
}
